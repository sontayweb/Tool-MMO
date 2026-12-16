"""
batch_mail_harvest.py — ARMS Enterprise V2.5 Batch Outlook OAuth2 Harvester & IVS Unlocker (ARMS-E11).

Upgrades in V2.5:
  - Reads MONGODB_URI & DB name dynamically from root `.env` (`arms_v2`) via `arms_config.py` (ZERO hardcoded `"arms"`!).
  - Decrypts `email_password_enc` directly via `ArmsCrypto` (AES-256-GCM wire-compatible with `@arms/shared`),
    falling back to `password_enc` / `raw.values` only if `email_password_enc` is missing.
  - Uses upgraded `OutlookTokenHarvester` (`#iShowSkip` bypass + `"Use your password"` switcher + fast lock detection).
  - Replaces hardcoded `seen_otps` with thread-safe `seen_message_ids` + `received_after_iso` timestamp filtering.
  - Optional `--proxy-file` rotation via `ProxyManager`.
  - Encrypts freshly captured Shopee cookies into `cookie_enc` & `shopee_cookies_enc`.
  - Strict Anti-Double-Spend Lock: `status: { $nin: ['SOLD', 'USED'] }` on every DB write.
"""
import argparse
import datetime
import queue
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Dict, Optional, Set

import pymongo

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from checker_engine.arms_config import get_arms_mongo_config
from checker_engine.crypto_utils import ArmsCrypto, get_default_crypto
from checker_engine.ivs_unlocker import IvsUnlocker
from checker_engine.logger import get_logger
from checker_engine.oauth2_mail_client import OAuth2MailClient
from checker_engine.outlook_token_harvester import OutlookTokenHarvester
from checker_engine.proxy_manager import ProxyManager

logger = get_logger()


def parse_args():
    parser = argparse.ArgumentParser(description="ARMS V2.5 Batch Outlook OAuth2 Harvester & IVS Unlocker")
    parser.add_argument(
        "--target",
        type=str,
        choices=["ivs_pending", "all_hotmails", "mail_platform"],
        default="ivs_pending",
        help="Đối tượng DWH: 'ivs_pending' (Shopee kẹt IVS), 'all_hotmails' (toàn kho Hotmail), hoặc 'mail_platform' (kho MAIL)",
    )
    parser.add_argument("--limit", type=int, default=10, help="Số lượng tài khoản xử lý (0 = toàn bộ)")
    parser.add_argument("--seed-email", type=str, default="", help="Seed email ưu tiên (tự chọn từ DWH nếu bỏ trống)")
    parser.add_argument("--seed-token", type=str, default="", help="Refresh token của Seed Email (tùy chọn)")
    parser.add_argument("--headless", action=argparse.BooleanOptionalAction, default=True, help="Chạy trình duyệt ẩn danh headless")
    parser.add_argument("--unlock-shopee", action=argparse.BooleanOptionalAction, default=True, help="Tự động mở khóa Shopee IVS sau khi có token")
    parser.add_argument("--capture-browser-cookies", action="store_true", default=False, help="Dùng Playwright để bắt full cookie SPC_EC khi mở link Shopee")
    parser.add_argument("--proxy-file", type=str, default="", help="File danh sách proxy (ip:port hoặc ip:port:user:pass)")
    parser.add_argument("--workers", type=int, default=2, help="Số luồng song song")
    parser.add_argument("--dry-run", action="store_true", default=False, help="Chạy thử nghiệm không ghi DB")
    return parser.parse_args()


def extract_mail_password(acc: Dict[str, Any], crypto: Optional[ArmsCrypto]) -> str:
    """Ưu tiên giải mã `email_password_enc` bằng AES-256-GCM; fallback an toàn nếu chưa có."""
    if crypto:
        ep = crypto.safe_decrypt(acc.get("email_password_enc"))
        if ep:
            return ep
        if (acc.get("platform") or "").upper() == "MAIL":
            p = crypto.safe_decrypt(acc.get("password_enc"))
            if p:
                return p
    raw_vals = (acc.get("raw") or {}).get("values") or []
    email = (acc.get("email") or "").lower()
    if email and isinstance(raw_vals, list):
        for i, v in enumerate(raw_vals):
            sv = str(v or "").strip()
            if sv.lower() == email and i + 1 < len(raw_vals):
                nxt = str(raw_vals[i + 1] or "").strip()
                if nxt and "@" not in nxt and not nxt.startswith("M.C") and len(nxt) < 50:
                    return nxt
    if isinstance(raw_vals, list) and len(raw_vals) > 4 and raw_vals[4]:
        cand = str(raw_vals[4]).strip()
        if "@" not in cand and not cand.startswith("M.C") and "SPC_F=" not in cand:
            return cand
    return ""


class BatchMailHarvester:
    def __init__(
        self,
        mongo_uri: Optional[str] = None,
        db_name: Optional[str] = None,
        seed_email: str = "",
        seed_token: str = "",
        workers: int = 2,
        proxy_file: str = "",
    ):
        cfg_uri, cfg_db = get_arms_mongo_config()
        self.mongo_uri = mongo_uri or cfg_uri
        self.db_name = db_name or cfg_db
        self.workers = max(1, workers)
        self.seed_q: "queue.Queue[str]" = queue.Queue()
        self.otp_lock = threading.Lock()
        self.seen_message_ids: Set[str] = set()

        self.client = pymongo.MongoClient(self.mongo_uri)
        self.db = self.client[self.db_name]
        self.crypto = get_default_crypto()
        self.proxy_mgr = ProxyManager(proxies_file=proxy_file) if proxy_file else None
        self.harvester = OutlookTokenHarvester()
        self.ivs_unlocker = IvsUnlocker()

        self.seed_email = seed_email.strip()
        self.seed_token = seed_token.strip()
        self.active_seeds: Dict[str, str] = {}

        # Nạp Seed Pool từ DWH (`arms_v2` — các tài khoản đã có mail_oauth2 hoạt động)
        seed_pool = list(
            self.db.accounts.find(
                {
                    "custom_metadata.mail_oauth2.refresh_token": {"$exists": True, "$ne": ""},
                    "mail_health_status": {"$ne": "TOKEN_EXPIRED"},
                },
                {"email": 1, "custom_metadata.mail_oauth2.refresh_token": 1},
            ).limit(400)
        )
        for s in seed_pool:
            em = (s.get("email") or "").strip()
            rt = ((s.get("custom_metadata") or {}).get("mail_oauth2") or {}).get("refresh_token")
            if em and rt:
                self.active_seeds[em] = rt

        if self.seed_email and self.seed_token:
            self.active_seeds[self.seed_email] = self.seed_token
        elif self.seed_email in self.active_seeds:
            self.seed_token = self.active_seeds[self.seed_email]
        elif self.active_seeds:
            self.seed_email = next(iter(self.active_seeds.keys()))
            self.seed_token = self.active_seeds[self.seed_email]

        for em in self.active_seeds:
            self.seed_q.put(em)
        logger.info(
            f"🌱 [DWH Seed Pool] DB={self.db_name} | {len(self.active_seeds)} active seeds | Primary: {self.seed_email or 'NONE'}"
        )

    def fetch_otp_from_seed(self, recovery_email: str, max_wait_sec: int = 35) -> Optional[str]:
        """Đón mã OTP 6 số mới nhất từ Microsoft gửi về seed account qua Graph API (chống trùng theo message_id)."""
        token = self.active_seeds.get(recovery_email) or self.seed_token
        if not token:
            logger.warning(f"⚠️ [Seed] Không có token cho recovery email {recovery_email}")
            return None

        # Chỉ nhận email đến trong vòng 90 giây trở lại đây
        cutoff_iso = (
            datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=90)
        ).strftime("%Y-%m-%dT%H:%M:%SZ")
        mail_client = OAuth2MailClient(email=recovery_email, refresh_token=token)
        deadline = time.time() + max_wait_sec

        while time.time() < deadline:
            time.sleep(2.5)
            with self.otp_lock:
                seen_snapshot = set(self.seen_message_ids)
            res = mail_client.read_inbox_and_extract_verification(
                platform="Microsoft",
                max_messages=6,
                seen_message_ids=seen_snapshot,
                received_after_iso=cutoff_iso,
            )
            if res and res.get("otp"):
                msg_id = res.get("message_id") or f"{recovery_email}:{res['otp']}"
                with self.otp_lock:
                    if msg_id not in self.seen_message_ids:
                        self.seen_message_ids.add(msg_id)
                        logger.info(f"🎉 [Seed] Bóc thành công OTP Microsoft mới cho {recovery_email}")
                        return res["otp"]
        return None

    def run_batch(
        self,
        target: str = "ivs_pending",
        limit: int = 10,
        headless: bool = True,
        unlock_shopee: bool = True,
        capture_browser_cookies: bool = False,
        dry_run: bool = False,
    ):
        if target == "all_hotmails":
            query = {
                "email": {"$regex": r"@(hotmail|outlook|live)\.", "$options": "i"},
                "status": {"$nin": ["SOLD", "USED"]},
                "custom_metadata.mail_oauth2.refresh_token": {"$exists": False},
            }
            target_label = f"Toàn bộ Hotmail/Outlook trong {self.db_name}"
        elif target == "mail_platform":
            query = {
                "platform": "MAIL",
                "email": {"$regex": r"@(hotmail|outlook|live)\.", "$options": "i"},
                "status": {"$nin": ["SOLD", "USED"]},
                "custom_metadata.mail_oauth2.refresh_token": {"$exists": False},
            }
            target_label = f"Kho MAIL Hotmail/Outlook trong {self.db_name}"
        else:
            query = {
                "platform": "SHOPEE",
                "health_status": "IVS_PENDING",
                "status": {"$nin": ["SOLD", "USED"]},
                "custom_metadata.mail_oauth2.refresh_token": {"$exists": False},
            }
            target_label = f"Shopee IVS_PENDING trong {self.db_name}"

        total_pending = self.db.accounts.count_documents(query)
        actual_limit = total_pending if limit <= 0 else min(limit, total_pending)

        logger.info("=" * 64)
        logger.info(f"🚀 [ARMS V2.5 DWH Harvester] {target_label}")
        logger.info(f"   Tồn kho cần cấp token: {total_pending:,} | Phiên này: {actual_limit:,} | Workers: {self.workers} | DryRun: {dry_run}")
        logger.info("=" * 64)

        cursor = self.db.accounts.find(query)
        if limit > 0:
            cursor = cursor.limit(limit)
        accounts = list(cursor)

        if not accounts:
            logger.info("ℹ️ Không có tài khoản nào cần xử lý.")
            return []

        results = []
        res_lock = threading.Lock()
        t0_batch = time.time()
        total_n = len(accounts)
        counter = {"done": 0}
        stagger = {"i": 0}

        def process_one(idx: int, acc: Dict[str, Any]):
            t0_acc = time.time()
            acc_id = acc["_id"]
            username = acc.get("username", "")
            email = (acc.get("email") or "").strip()
            email_password = extract_mail_password(acc, self.crypto)
            tag = f"[{idx}/{total_n}] {username} ({email})"

            def finish(status: str):
                with res_lock:
                    results.append({"email": email, "username": username, "status": status, "dur": time.time() - t0_acc})
                    counter["done"] += 1
                    d = counter["done"]
                    if d % 10 == 0:
                        succ_n = sum(1 for r in results if any(k in r["status"] for k in ("LIVE", "TOKEN", "OTP", "SUCCESS")))
                        el = max(0.1, time.time() - t0_batch)
                        logger.info(f"📊 [CHECKPOINT] {d}/{actual_limit} | OK: {succ_n} ({succ_n*100/d:.1f}%) | {d*3600/el:.0f} nick/h | Seeds: {len(self.active_seeds)}")

            if not email or not email_password:
                logger.warning(f"❌ {tag} | Thiếu email hoặc email_password_enc")
                finish("SKIPPED_NO_CREDENTIALS")
                return

            proxy_url = self.proxy_mgr.get_proxy() if self.proxy_mgr else None
            current_seed = self.seed_email
            borrowed = False
            if self.active_seeds:
                try:
                    current_seed = self.seed_q.get(timeout=900)
                    borrowed = True
                except queue.Empty:
                    current_seed = self.seed_email

            try:
                ok, rt, _, err = self.harvester.harvest_refresh_token(
                    email=email,
                    password=email_password,
                    headless=headless,
                    recovery_email=current_seed,
                    recovery_otp_provider=self.fetch_otp_from_seed if self.active_seeds else None,
                    proxy_url=proxy_url,
                )
            except Exception as e:
                ok, rt, err = False, None, f"exception_{type(e).__name__}"
            finally:
                if borrowed:
                    self.seed_q.put(current_seed)

            if self.proxy_mgr and proxy_url:
                self.proxy_mgr.report_result(proxy_url, ok=(ok or err in ("wrong_password", "account_locked", "account_not_found")))

            dur_acc = time.time() - t0_acc
            if not ok or not rt:
                logger.warning(f"❌ {tag} | Thu Token thất bại: {err} ({dur_acc:.1f}s)")
                if not dry_run and err in ("account_locked", "wrong_password", "account_not_found"):
                    self.db.accounts.update_one(
                        {"_id": acc_id, "status": {"$nin": ["SOLD", "USED"]}},
                        {"$set": {"mail_health_status": err.upper()}},
                    )
                finish(f"FAILED_{err}")
                return

            logger.info(f"✅ {tag} | Thu Token thành công (len={len(rt)}) trong {dur_acc:.1f}s")
            shopee_status = "TOKEN_ONLY"
            captured_cookies_str = ""

            if unlock_shopee and (acc.get("platform") or "SHOPEE").upper() == "SHOPEE":
                try:
                    ok_mail, link, otp, _ = self.ivs_unlocker.read_shopee_mail_and_extract_link(
                        email=email, refresh_token=rt, proxy_url=proxy_url
                    )
                    if ok_mail and link:
                        ok_act, final_url, ck_map = self.ivs_unlocker.activate_shopee_verification_link(
                            link, use_browser=capture_browser_cookies, proxy_url=proxy_url
                        )
                        if ck_map:
                            captured_cookies_str = "; ".join(f"{k}={v}" for k, v in ck_map.items() if k and v)
                        shopee_status = "IVS_UNLOCKED_LIVE" if ok_act else f"LINK_ACTIVATION_FAILED_{final_url[:40]}"
                    elif ok_mail and otp:
                        shopee_status = f"OTP_EXTRACTED_{otp}"
                    else:
                        shopee_status = "NO_SHOPEE_MAIL"
                except Exception as e:
                    shopee_status = f"TOKEN_ONLY_MAILERR_{type(e).__name__}"

            if not dry_run:
                now_dt = datetime.datetime.now(datetime.timezone.utc)
                update_fields: Dict[str, Any] = {
                    "custom_metadata.mail_oauth2": {
                        "refresh_token": rt,
                        "scope": "offline_access https://graph.microsoft.com/Mail.Read",
                        "harvested_at": now_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    },
                    "recovery_email": current_seed or acc.get("recovery_email"),
                    "mail_health_status": "TOKEN_ACTIVE",
                }
                if shopee_status == "IVS_UNLOCKED_LIVE":
                    update_fields["health_status"] = "LIVE"
                    update_fields["status"] = "AVAILABLE"
                    update_fields["data_layer"] = "CORE"
                    update_fields["legacy_unverified"] = False
                    update_fields["health_checked_at"] = now_dt
                    if captured_cookies_str and self.crypto:
                        enc_ck = self.crypto.encrypt(captured_cookies_str)
                        update_fields["cookie_enc"] = enc_ck
                        update_fields["shopee_cookies_enc"] = enc_ck
                        update_fields["quality.has_cookie"] = True

                self.db.accounts.update_one(
                    {"_id": acc_id, "status": {"$nin": ["SOLD", "USED"]}},
                    {"$set": update_fields},
                )
                logger.info(f"💾 {tag} | Đã lưu DB {self.db_name} ({shopee_status})")

            # Mở rộng Seed Pool tự động
            if email not in self.active_seeds:
                self.active_seeds[email] = rt
                self.seed_q.put(email)
            else:
                self.active_seeds[email] = rt
            finish(shopee_status)

        def worker_task(idx: int, acc: Dict[str, Any]):
            with res_lock:
                stagger["i"] += 1
                delay = (stagger["i"] - 1) * 3 if stagger["i"] <= self.workers else 0
            if delay:
                time.sleep(delay)
            process_one(idx, acc)

        with ThreadPoolExecutor(max_workers=self.workers) as ex:
            futs = [ex.submit(worker_task, i, a) for i, a in enumerate(accounts, 1)]
            for f in futs:
                try:
                    f.result()
                except Exception as e:
                    logger.error(f"Worker exception: {e}")

        total_time = max(0.1, time.time() - t0_batch)
        succ = sum(1 for r in results if any(k in r["status"] for k in ("LIVE", "TOKEN", "OTP", "SUCCESS")))
        logger.info("\n" + "=" * 64)
        logger.info(f"📊 TỔNG KẾT BATCH ({self.db_name}): OK {succ}/{len(results)} ({succ*100/max(1, len(results)):.1f}%) | {total_time:.1f}s")
        logger.info("=" * 64)
        return results


if __name__ == "__main__":
    args = parse_args()
    harvester = BatchMailHarvester(
        seed_email=args.seed_email,
        seed_token=args.seed_token,
        workers=args.workers,
        proxy_file=args.proxy_file,
    )
    harvester.run_batch(
        target=args.target,
        limit=args.limit,
        headless=args.headless,
        unlock_shopee=args.unlock_shopee,
        capture_browser_cookies=args.capture_browser_cookies,
        dry_run=args.dry_run,
    )
