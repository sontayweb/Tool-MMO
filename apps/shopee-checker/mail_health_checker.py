"""
mail_health_checker.py — ARMS V2.5 Mail OAuth2 Token Health Checker & Cross-Ecosystem OTP Bridge (ARMS-E14).

Capabilities:
  1. Validates all accounts in `arms_v2` carrying `custom_metadata.mail_oauth2.refresh_token`
     against Microsoft OAuth2 Token Endpoint (0.4s/account, zero browser overhead).
  2. Persists rotated refresh tokens and updates `mail_health_status` (`TOKEN_ACTIVE` | `TOKEN_EXPIRED`)
     under strict Anti-Double-Spend Lock (`status: { $nin: ['SOLD', 'USED'] }`).
  3. Optional `--bridge-otp TikTok|Shopee`: extracts recent OTPs via Graph API and writes them to
     `TikTokTool.otps` (with 10-minute TTL index) for 100% plug-and-play compatibility with
     `mmo-automation-suite/apps/tiktok-auto`!
"""
import argparse
import datetime
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Dict, Optional

import pymongo

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from checker_engine.arms_config import get_arms_mongo_config
from checker_engine.logger import get_logger
from checker_engine.oauth2_mail_client import OAuth2MailClient
from checker_engine.proxy_manager import ProxyManager

logger = get_logger()


class MailHealthCheckerService:
    def __init__(
        self,
        mongo_uri: Optional[str] = None,
        db_name: Optional[str] = None,
        proxy_file: str = "",
        workers: int = 8,
    ):
        cfg_uri, cfg_db = get_arms_mongo_config()
        self.mongo_uri = mongo_uri or cfg_uri
        self.db_name = db_name or cfg_db
        self.workers = max(1, workers)
        self.client = pymongo.MongoClient(self.mongo_uri)
        self.db = self.client[self.db_name]
        self.proxy_mgr = ProxyManager(proxies_file=proxy_file) if proxy_file else None

    def _publish_otp_to_tiktok_bus(self, email: str, otp: str, platform: str) -> None:
        """Đồng bộ OTP sang MongoDB Data Bus `TikTokTool.otps` tương thích 100% với mmo-automation-suite/tiktok-auto."""
        col = self.client["TikTokTool"]["otps"]
        now = datetime.datetime.now(datetime.timezone.utc)
        col.create_index([("expires_at", pymongo.ASCENDING)], expireAfterSeconds=0, background=True)
        col.update_one(
            {"email": email.lower()},
            {
                "$set": {
                    "email": email.lower(),
                    "otp": otp,
                    "platform": platform,
                    "source": "ARMS_GRAPH_API_V25",
                    "updated_at": now,
                    "expires_at": now + datetime.timedelta(minutes=10),
                }
            },
            upsert=True,
        )

    def run(
        self,
        limit: int = 100,
        only_unchecked: bool = False,
        bridge_otp_platform: str = "",
        dry_run: bool = False,
    ) -> Dict[str, int]:
        query: Dict[str, Any] = {
            "custom_metadata.mail_oauth2.refresh_token": {"$exists": True, "$ne": ""},
            "status": {"$nin": ["SOLD", "USED", "TRASH"]},
        }
        if only_unchecked:
            query["mail_health_status"] = {"$nin": ["TOKEN_ACTIVE", "TOKEN_EXPIRED"]}

        cursor = self.db.accounts.find(
            query,
            {"username": 1, "email": 1, "platform": 1, "custom_metadata.mail_oauth2": 1},
        )
        if limit > 0:
            cursor = cursor.limit(limit)
        accounts = list(cursor)

        stats = {"total": len(accounts), "active": 0, "expired": 0, "network_error": 0, "otps_bridged": 0}
        if not accounts:
            logger.info(f"[MailHealthChecker] Không có tài khoản nào cần kiểm tra trong {self.db_name}.")
            return stats

        logger.info(
            f"📧 [MailHealthChecker] DB={self.db_name} | Checking {len(accounts)} OAuth2 tokens "
            f"(workers={self.workers}, bridge_otp={bridge_otp_platform or 'OFF'}, dry_run={dry_run})"
        )

        def check_one(acc: Dict[str, Any]):
            email = (acc.get("email") or acc.get("username") or "").strip()
            rt = ((acc.get("custom_metadata") or {}).get("mail_oauth2") or {}).get("refresh_token", "")
            proxy = self.proxy_mgr.get_proxy() if self.proxy_mgr else None
            client = OAuth2MailClient(email=email, refresh_token=rt, proxy_url=proxy)
            ok, status_str, rotated_rt, detail = client.check_token_health()
            if self.proxy_mgr and proxy:
                self.proxy_mgr.report_result(proxy, ok=(status_str != "NETWORK_ERROR"), reason=detail[:40])

            bridged = False
            if ok and bridge_otp_platform:
                mail_res = client.read_inbox_and_extract_verification(platform=bridge_otp_platform, max_messages=5)
                if mail_res and mail_res.get("otp") and not dry_run:
                    self._publish_otp_to_tiktok_bus(email, mail_res["otp"], bridge_otp_platform)
                    bridged = True

            if not dry_run and status_str in ("TOKEN_ACTIVE", "TOKEN_EXPIRED"):
                now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                update_set: Dict[str, Any] = {
                    "mail_health_status": status_str,
                    "custom_metadata.mail_oauth2.last_checked_at": now_iso,
                }
                if ok and rotated_rt and rotated_rt != rt:
                    update_set["custom_metadata.mail_oauth2.refresh_token"] = rotated_rt
                if (acc.get("platform") or "").upper() == "MAIL":
                    update_set["health_status"] = "LIVE" if ok else "DEAD"
                    update_set["status"] = "AVAILABLE" if ok else "ERROR"
                self.db.accounts.update_one(
                    {"_id": acc["_id"], "status": {"$nin": ["SOLD", "USED"]}},
                    {"$set": update_set},
                )
            return status_str, bridged

        with ThreadPoolExecutor(max_workers=self.workers) as ex:
            futs = [ex.submit(check_one, a) for a in accounts]
            for f in as_completed(futs):
                st, bridged = f.result()
                if st == "TOKEN_ACTIVE":
                    stats["active"] += 1
                elif st == "TOKEN_EXPIRED":
                    stats["expired"] += 1
                else:
                    stats["network_error"] += 1
                if bridged:
                    stats["otps_bridged"] += 1

        logger.info(
            f"✅ [MailHealthChecker] Done: active={stats['active']}/{stats['total']}, "
            f"expired={stats['expired']}, net_err={stats['network_error']}, otps_bridged={stats['otps_bridged']}"
        )
        return stats


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="ARMS V2.5 Mail OAuth2 Health Checker & OTP Bridge (ARMS-E14)")
    parser.add_argument("--limit", type=int, default=100, help="Số lượng token tối đa (0 = toàn bộ)")
    parser.add_argument("--only-unchecked", action="store_true", help="Chỉ check các nick chưa có mail_health_status")
    parser.add_argument("--bridge-otp", default="", help="Đẩy OTP mới sang TikTokTool.otps cho platform (VD: TikTok hoặc Shopee)")
    parser.add_argument("--workers", type=int, default=8, help="Số luồng song song")
    parser.add_argument("--proxy-file", default="", help="File danh sách proxy")
    parser.add_argument("--dry-run", action="store_true", help="Chạy thử không cập nhật DB")
    args = parser.parse_args()

    svc = MailHealthCheckerService(proxy_file=args.proxy_file, workers=args.workers)
    svc.run(
        limit=args.limit,
        only_unchecked=args.only_unchecked,
        bridge_otp_platform=args.bridge_otp,
        dry_run=args.dry_run,
    )
