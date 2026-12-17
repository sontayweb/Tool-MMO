"""
cookie_keepalive.py — ARMS V2.5 Shopee Cookie Keep-Alive & Coin Sync Daemon (ARMS-E12).

Keeps existing Shopee session cookies alive and refreshes coin balances WITHOUT password login
(zero risk of triggering Shopee IVS/98 or Captcha/89):
  - Queries `arms_v2.accounts` for Shopee accounts with `cookie_enc` or `shopee_cookies_enc`
    (`status: { $nin: ['SOLD', 'USED'] }`).
  - Decrypts cookie via `ArmsCrypto` (AES-256-GCM wire-compatible with `@arms/shared`).
  - Calls `GET https://shopee.vn/api/v4/coin/get_user_coins_summary` (+ optional `/api/v4/order/get_checkout_list`).
  - Updates `coins`, `health_status: 'LIVE'`, `health_checked_at` on success, or marks `SOFT_DEAD` if cookie expired.
"""
import argparse
import datetime
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Dict, Optional

import pymongo
from curl_cffi import requests as cffi_requests

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from checker_engine.arms_config import get_arms_mongo_config
from checker_engine.crypto_utils import get_default_crypto
from checker_engine.logger import get_logger
from checker_engine.proxy_manager import ProxyManager

logger = get_logger()


def parse_cookie_string(raw_cookie: str) -> Dict[str, str]:
    """Chuẩn hóa chuỗi Cookie Shopee (`SPC_F=...; SPC_EC=...` hoặc `.shopee.vn=SPC_F=...`) thành dict."""
    cookies: Dict[str, str] = {}
    if not raw_cookie:
        return cookies
    cleaned = raw_cookie.replace(".shopee.vn=", "")
    for part in cleaned.split(";"):
        part = part.strip()
        if "=" in part:
            k, v = part.split("=", 1)
            k = k.strip()
            v = v.strip()
            if k and v:
                cookies[k] = v
    return cookies


def ping_shopee_cookie(
    cookie_dict: Dict[str, str],
    proxy: Optional[str] = None,
    timeout: int = 10,
) -> Dict[str, Any]:
    """
    Gọi nhẹ `/api/v4/coin/get_user_coins_summary` bằng Cookie sẵn có.
    Trả về: `{alive: bool, coins: int, expired: bool, error: str}`.
    """
    # Chỉ cookie phiên đăng nhập thực sự (SPC_EC / SPC_ST / SPC_U / SPC_CDS_V4) mới dùng để ping Xu;
    # Tài khoản chỉ có `SPC_F` (device fingerprint) KHÔNG được xem là expired để tránh hạ oan nick LIVE!
    if not cookie_dict or not any(k in cookie_dict for k in ("SPC_EC", "SPC_ST", "SPC_U", "SPC_CDS_V4")):
        return {
            "alive": False,
            "coins": 0,
            "expired": False,
            "no_auth_cookie": True,
            "error": "missing_auth_cookie",
        }

    headers = {
        "accept": "application/json",
        "accept-language": "vi-VN,vi;q=0.9,en-US;q=0.8",
        "referer": "https://shopee.vn/user/coin",
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "x-api-source": "pc",
        "x-requested-with": "XMLHttpRequest",
        "x-shopee-language": "vi",
        "x-csrftoken": cookie_dict.get("csrftoken", ""),
    }
    proxies = {"http": proxy, "https": proxy} if proxy else None

    try:
        resp = cffi_requests.get(
            "https://shopee.vn/api/v4/coin/get_user_coins_summary",
            headers=headers,
            cookies=cookie_dict,
            proxies=proxies,
            impersonate="chrome120",
            timeout=timeout,
        )
        if resp.status_code in (401, 403):
            return {"alive": False, "coins": 0, "expired": True, "error": f"http_{resp.status_code}"}
        if resp.status_code == 429:
            return {"alive": False, "coins": 0, "expired": False, "error": "rate_limit_429"}
        if resp.status_code != 200:
            return {"alive": False, "coins": 0, "expired": False, "error": f"http_{resp.status_code}"}

        payload = resp.json()
        err_code = payload.get("error", 0)
        data = payload.get("data") or {}
        if err_code in (0, None) and ("user_coins" in data or "expiring_coins" in data):
            return {
                "alive": True,
                "coins": int(data.get("user_coins", 0) or 0),
                "expiring_coins": int(data.get("expiring_coins", 0) or 0),
                "expired": False,
                "error": "",
            }
        # Shopee trả error=1 / error=90309999 khi cookie hết hạn đăng nhập
        return {"alive": False, "coins": 0, "expired": True, "error": f"shopee_err_{err_code}"}
    except Exception as e:
        return {"alive": False, "coins": 0, "expired": False, "error": str(e)}


class CookieKeepAliveService:
    def __init__(
        self,
        mongo_uri: Optional[str] = None,
        db_name: Optional[str] = None,
        proxy_file: str = "",
        workers: int = 4,
    ):
        cfg_uri, cfg_db = get_arms_mongo_config()
        self.mongo_uri = mongo_uri or cfg_uri
        self.db_name = db_name or cfg_db
        self.workers = max(1, workers)
        self.client = pymongo.MongoClient(self.mongo_uri)
        self.db = self.client[self.db_name]
        self.crypto = get_default_crypto()
        self.proxy_mgr = ProxyManager(proxies_file=proxy_file) if proxy_file else None

    def run(self, only_live: bool = True, limit: int = 50, dry_run: bool = False) -> Dict[str, int]:
        query: Dict[str, Any] = {
            "platform": "SHOPEE",
            "status": {"$nin": ["SOLD", "USED", "TRASH"]},
            "$or": [
                {"shopee_cookies_enc": {"$exists": True, "$ne": None, "$ne": ""}},
                {"cookie_enc": {"$exists": True, "$ne": None, "$ne": ""}},
            ],
        }
        if only_live:
            query["health_status"] = "LIVE"

        cursor = self.db.accounts.find(query).sort("health_checked_at", 1)
        if limit > 0:
            cursor = cursor.limit(limit)
        accounts = list(cursor)

        stats = {"total": len(accounts), "alive": 0, "expired": 0, "skipped_no_auth": 0, "network_error": 0, "total_coins": 0}
        if not accounts:
            logger.info(f"[CookieKeepAlive] Không tìm thấy tài khoản Shopee có Cookie trong {self.db_name}.")
            return stats

        logger.info(f"🍪 [CookieKeepAlive] DB={self.db_name} | Checking {len(accounts)} accounts (workers={self.workers}, dry_run={dry_run})")

        def check_one(acc: Dict[str, Any]):
            raw_ck = ""
            if self.crypto:
                raw_ck = self.crypto.safe_decrypt(acc.get("shopee_cookies_enc")) or self.crypto.safe_decrypt(acc.get("cookie_enc"))
            ck_dict = parse_cookie_string(raw_ck)
            proxy = self.proxy_mgr.get_proxy() if self.proxy_mgr else None
            res = ping_shopee_cookie(ck_dict, proxy=proxy)
            if self.proxy_mgr and proxy:
                self.proxy_mgr.report_result(proxy, ok=(res["alive"] or res["expired"]), reason=res.get("error", ""))

            now_dt = datetime.datetime.now(datetime.timezone.utc)
            if not dry_run:
                if res["alive"]:
                    self.db.accounts.update_one(
                        {"_id": acc["_id"], "status": {"$nin": ["SOLD", "USED"]}},
                        {
                            "$set": {
                                "coins": res["coins"],
                                "health_status": "LIVE",
                                "status": "AVAILABLE",
                                "data_layer": "CORE",
                                "legacy_unverified": False,
                                "health_checked_at": now_dt,
                                "quality.last_check_at": now_dt,
                                "quality.last_check_result": f"COOKIE_ALIVE (coins={res['coins']})",
                            }
                        },
                    )
                elif res["expired"]:
                    # Đánh dấu SOFT_DEAD (không đánh DEAD) vì password vẫn có thể còn sống!
                    self.db.accounts.update_one(
                        {"_id": acc["_id"], "status": {"$nin": ["SOLD", "USED"]}},
                        {
                            "$set": {
                                "health_status": "SOFT_DEAD",
                                "health_checked_at": now_dt,
                                "quality.last_check_at": now_dt,
                                "quality.last_check_result": f"COOKIE_EXPIRED ({res['error']})",
                            }
                        },
                    )
            return res

        with ThreadPoolExecutor(max_workers=self.workers) as ex:
            futs = [ex.submit(check_one, a) for a in accounts]
            for f in as_completed(futs):
                r = f.result()
                if r["alive"]:
                    stats["alive"] += 1
                    stats["total_coins"] += r.get("coins", 0)
                elif r.get("no_auth_cookie"):
                    stats["skipped_no_auth"] += 1
                elif r["expired"]:
                    stats["expired"] += 1
                else:
                    stats["network_error"] += 1

        logger.info(
            f"✅ [CookieKeepAlive] Done: alive={stats['alive']}/{stats['total']}, "
            f"expired={stats['expired']}, skipped_no_auth={stats['skipped_no_auth']}, "
            f"net_err={stats['network_error']}, coins={stats['total_coins']:,}"
        )
        return stats


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="ARMS V2.5 Shopee Cookie Keep-Alive & Coin Sync (ARMS-E12)")
    parser.add_argument("--all-cookies", action="store_true", help="Kiểm tra toàn bộ nick có cookie (mặc định chỉ check nick LIVE)")
    parser.add_argument("--limit", type=int, default=50, help="Số lượng nick tối đa (0 = tất cả)")
    parser.add_argument("--workers", type=int, default=4, help="Số luồng song song")
    parser.add_argument("--proxy-file", default="", help="File danh sách proxy")
    parser.add_argument("--dry-run", action="store_true", help="Chạy thử không cập nhật DB")
    args = parser.parse_args()

    svc = CookieKeepAliveService(proxy_file=args.proxy_file, workers=args.workers)
    svc.run(only_live=not args.all_cookies, limit=args.limit, dry_run=args.dry_run)
