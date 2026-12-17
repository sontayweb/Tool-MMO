"""
ivs_unlocker.py — ARMS V2.5 End-to-End Shopee IVS & Outlook OAuth2 Verification Engine (ARMS-E11).

Combines:
  1. OAuth2 Refresh Token Harvest (via upgraded OutlookTokenHarvester with #iShowSkip + Use Password)
  2. Microsoft Graph API Mail Reading (anti-stale message_id & received_after filter)
  3. Fast HTTP link activation (httpx) + Optional Playwright Full Cookie Capture (SPC_EC / SPC_ST / SPC_U)
     inspired by mmo-automation-suite/outlook-tool/ivs_listener.py.
"""
import datetime
import time
from typing import Any, Dict, Optional, Set, Tuple

import httpx

from checker_engine.logger import get_logger
from checker_engine.oauth2_mail_client import OAuth2MailClient
from checker_engine.outlook_token_harvester import OutlookTokenHarvester

logger = get_logger()


class IvsUnlocker:
    def __init__(
        self,
        client_id: str = "9e5f94bc-e8a4-4e73-b8be-63364c29d753",
        proxy_url: Optional[str] = None,
    ):
        self.client_id = client_id
        self.proxy_url = proxy_url
        self.harvester = OutlookTokenHarvester(client_id=client_id)

    def harvest_token_if_needed(
        self,
        email: str,
        email_password: str,
        current_refresh_token: Optional[str] = None,
        recovery_email: str = "",
        recovery_otp_provider=None,
        proxy_url: Optional[str] = None,
    ) -> Tuple[bool, Optional[str], str]:
        """
        Kiểm tra và thu refresh_token cho hòm mail Outlook:
        - Nếu đã có token: thử refresh bằng API thuần (0.4s).
        - Nếu chưa có hoặc hết hạn: chạy Harvester State-Machine V2.5.
        """
        eff_proxy = proxy_url or self.proxy_url
        masked = email[:3] + "***@" + email.split("@")[1] if "@" in email else email

        if current_refresh_token:
            client = OAuth2MailClient(
                email=email,
                refresh_token=current_refresh_token,
                client_id=self.client_id,
                proxy_url=eff_proxy,
            )
            ok, _, new_rt, err = client.refresh_access_token()
            if ok:
                return True, new_rt or current_refresh_token, "TOKEN_ALREADY_VALID"
            logger.info(f"[IvsUnlocker] [{masked}] Token cũ hết hạn ({err}), kích hoạt Harvester thu token mới...")

        if not email_password:
            return False, None, "MISSING_EMAIL_PASSWORD"

        t0 = time.time()
        ok, rt, _, err = self.harvester.harvest_refresh_token(
            email=email,
            password=email_password,
            headless=True,
            recovery_email=recovery_email,
            recovery_otp_provider=recovery_otp_provider,
            proxy_url=eff_proxy,
        )
        dur = time.time() - t0

        if ok and rt:
            logger.info(f"✅ [IvsUnlocker] [{masked}] Thu thành công refresh_token mới trong {dur:.1f}s")
            return True, rt, "HARVEST_SUCCESS"
        logger.warning(f"❌ [IvsUnlocker] [{masked}] Thu token thất bại: {err} ({dur:.1f}s)")
        return False, None, err

    def read_shopee_mail_and_extract_link(
        self,
        email: str,
        refresh_token: str,
        max_messages: int = 8,
        received_after_iso: Optional[str] = None,
        seen_message_ids: Optional[Set[str]] = None,
        proxy_url: Optional[str] = None,
    ) -> Tuple[bool, Optional[str], Optional[str], str]:
        """
        Dùng Microsoft Graph API đọc hòm thư và bóc link xác minh Shopee dlink hoặc OTP.
        Trả về (success, verification_link, otp, msg).
        """
        client = OAuth2MailClient(
            email=email,
            refresh_token=refresh_token,
            client_id=self.client_id,
            proxy_url=proxy_url or self.proxy_url,
        )
        res = client.read_inbox_and_extract_verification(
            platform="Shopee",
            max_messages=max_messages,
            received_after_iso=received_after_iso,
            seen_message_ids=seen_message_ids,
        )
        if res:
            return True, res.get("verification_link"), res.get("otp"), "OK"
        return False, None, None, "NO_SHOPEE_MAIL_FOUND"

    def activate_shopee_verification_link(
        self,
        link: str,
        timeout_sec: int = 20,
        existing_cookies: Optional[Dict[str, str]] = None,
        use_browser: bool = False,
        proxy_url: Optional[str] = None,
    ) -> Tuple[bool, str, Dict[str, str]]:
        """
        Kích hoạt link xác minh Shopee dlink (`https://vn.shp.ee/dlink/...`).
        - Mặc định `use_browser=False`: HTTP GET nhanh (< 1s) bằng `httpx`.
        - `use_browser=True`: mở Playwright headless để chạy JS redirect & thu full auth cookies (`SPC_EC`/`SPC_ST`).
        """
        if not link:
            return False, "EMPTY_LINK", {}

        eff_proxy = proxy_url or self.proxy_url
        if use_browser:
            return self._activate_via_playwright(link, existing_cookies=existing_cookies, timeout_sec=timeout_sec, proxy_url=eff_proxy)

        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
        }
        client_kwargs: Dict[str, Any] = {
            "follow_redirects": True,
            "timeout": timeout_sec,
            "headers": headers,
        }
        if eff_proxy:
            client_kwargs["proxy"] = eff_proxy
        if existing_cookies:
            client_kwargs["cookies"] = existing_cookies

        try:
            with httpx.Client(**client_kwargs) as client:
                resp = client.get(link)
                final_url = str(resp.url)
                cookies = {**(existing_cookies or {}), **dict(resp.cookies)}
                body_low = (resp.text or "")[:4000].lower()
                final_low = final_url.lower()
                is_non_verify = (
                    "help.shopee.vn" in final_low
                    or "/portal/" in final_low
                    or "universal-link" in final_low
                )
                is_expired = (
                    "/buyer/login" in final_low
                    or "link has expired" in body_low
                    or "liên kết đã hết hạn" in body_low
                    or "link đã hết hạn" in body_low
                    or "invalid link" in body_low
                )
                if is_non_verify:
                    logger.info(f"⏭️ [IvsUnlocker] Bỏ qua link CSKH không phải link xác minh: {final_url[:70]}")
                    return False, "NOT_VERIFY_LINK", cookies
                if resp.status_code == 200 and not is_expired:
                    logger.info(f"✅ [IvsUnlocker] Kích hoạt thành công link Shopee: {final_url[:70]}")
                    return True, final_url, cookies
                if is_expired:
                    logger.info(f"⏳ [IvsUnlocker] Link xác minh Shopee đã hết hạn: {final_url[:70]}")
                    return False, "LINK_EXPIRED", cookies
                logger.warning(f"⚠️ [IvsUnlocker] Shopee trả về HTTP {resp.status_code} khi kích hoạt link")
                return False, f"HTTP_{resp.status_code}", cookies
        except Exception as e:
            logger.error(f"❌ [IvsUnlocker] Lỗi kích hoạt link Shopee: {e}")
            return False, str(e), {}

    def _activate_via_playwright(
        self,
        link: str,
        existing_cookies: Optional[Dict[str, str]] = None,
        timeout_sec: int = 25,
        proxy_url: Optional[str] = None,
    ) -> Tuple[bool, str, Dict[str, str]]:
        """Mở link xác minh Shopee qua Playwright headless để chạy JS & trích xuất Full Cookies."""
        try:
            from playwright.sync_api import sync_playwright

            with sync_playwright() as p:
                launch_kwargs: Dict[str, Any] = {
                    "headless": True,
                    "args": ["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"],
                }
                if proxy_url:
                    launch_kwargs["proxy"] = {"server": proxy_url}
                from checker_engine.browser_launcher import launch_chromium_sync

                browser = launch_chromium_sync(p, **launch_kwargs)
                try:
                    context = browser.new_context(
                        user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                    )
                    if existing_cookies:
                        context.add_cookies([
                            {"name": k, "value": v, "domain": ".shopee.vn", "path": "/"}
                            for k, v in existing_cookies.items()
                            if k and v
                        ])
                    page = context.new_page()
                    page.goto(link, wait_until="domcontentloaded", timeout=timeout_sec * 1000)
                    page.wait_for_timeout(3500)
                    final_url = page.url
                    cookie_map = {c["name"]: c["value"] for c in context.cookies("https://shopee.vn")}
                    has_auth = any(k in cookie_map for k in ("SPC_ST", "SPC_EC", "SPC_CDS_V4", "SPC_U"))
                    return bool(has_auth or "shopee.vn" in final_url), final_url, cookie_map
                finally:
                    browser.close()
        except Exception as e:
            logger.error(f"❌ [IvsUnlocker] Lỗi kích hoạt link Shopee qua Playwright: {e}")
            return False, str(e), {}


def run_ivs_token_unlock_batch(
    mongo_uri: Optional[str] = None,
    db_name: Optional[str] = None,
    limit: int = 395,
    workers: int = 8,
    use_browser: bool = False,
    proxy_file: str = "",
    dry_run: bool = False,
) -> Dict[str, int]:
    """
    Quét thuần Microsoft Graph API (zero browser overhead) trên các tài khoản Shopee `IVS_PENDING`
    ĐÃ CÓ `mail_oauth2.refresh_token` trong DWH (`arms_v2`):
      1. Xác thực & xoay vòng token OAuth2 nếu còn sống.
      2. Đọc hòm thư tìm link xác minh Shopee (`shp.ee/dlink`, `shopee.vn/verify`) hoặc OTP.
      3. Kích hoạt link xác minh nếu còn hiệu lực và nâng trạng thái `LIVE` (khóa chống bán trùng `SOLD`/`USED`).
    """
    from concurrent.futures import ThreadPoolExecutor, as_completed
    import pymongo
    from checker_engine.arms_config import get_arms_mongo_config
    from checker_engine.crypto_utils import get_default_crypto
    from checker_engine.proxy_manager import ProxyManager

    cfg_uri, cfg_db = get_arms_mongo_config()
    client = pymongo.MongoClient(mongo_uri or cfg_uri)
    db = client[db_name or cfg_db]
    crypto = get_default_crypto()
    proxy_mgr = ProxyManager(proxies_file=proxy_file) if proxy_file else None
    unlocker = IvsUnlocker()

    query = {
        "platform": "SHOPEE",
        "health_status": "IVS_PENDING",
        "status": {"$nin": ["SOLD", "USED", "TRASH"]},
        "custom_metadata.mail_oauth2.refresh_token": {"$exists": True, "$ne": ""},
    }
    cursor = db.accounts.find(
        query,
        {"username": 1, "email": 1, "custom_metadata.mail_oauth2": 1},
    )
    if limit > 0:
        cursor = cursor.limit(limit)
    accounts = list(cursor)

    stats: Dict[str, int] = {
        "total": len(accounts),
        "token_active": 0,
        "token_expired": 0,
        "network_error": 0,
        "link_found": 0,
        "unlocked_live": 0,
        "link_expired": 0,
        "otp_found": 0,
        "no_mail_found": 0,
    }
    if not accounts:
        client.close()
        return stats

    logger.info(
        f"🔓 [IvsTokenUnlock] DB={db_name or cfg_db} | Scanning {len(accounts)} Shopee IVS_PENDING "
        f"accounts with existing OAuth2 tokens (workers={workers}, dry_run={dry_run})"
    )

    def process_one(acc: Dict[str, Any]) -> Dict[str, int]:
        local = {k: 0 for k in stats if k != "total"}
        email = (acc.get("email") or acc.get("username") or "").strip()
        rt = ((acc.get("custom_metadata") or {}).get("mail_oauth2") or {}).get("refresh_token", "")
        proxy = proxy_mgr.get_proxy() if proxy_mgr else None
        mc = OAuth2MailClient(email=email, refresh_token=rt, proxy_url=proxy)
        ok, status_str, rotated_rt, detail = mc.check_token_health()
        if proxy_mgr and proxy:
            proxy_mgr.report_result(proxy, ok=(status_str != "NETWORK_ERROR"), reason=detail[:40])

        now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        update_set: Dict[str, Any] = {
            "custom_metadata.ivs_last_mail_scan_at": now_iso,
        }
        if status_str == "TOKEN_ACTIVE":
            local["token_active"] = 1
            update_set["mail_health_status"] = "TOKEN_ACTIVE"
            update_set["custom_metadata.mail_oauth2.last_checked_at"] = now_iso
            if rotated_rt and rotated_rt != rt:
                update_set["custom_metadata.mail_oauth2.refresh_token"] = rotated_rt
        elif status_str == "TOKEN_EXPIRED":
            local["token_expired"] = 1
            update_set["mail_health_status"] = "TOKEN_EXPIRED"
            update_set["custom_metadata.mail_oauth2.last_checked_at"] = now_iso
            if not dry_run:
                db.accounts.update_one(
                    {"_id": acc["_id"], "status": {"$nin": ["SOLD", "USED"]}},
                    {"$set": update_set},
                )
            return local
        else:
            local["network_error"] = 1
            return local

        res = mc.read_inbox_and_extract_verification(platform="Shopee", max_messages=8)
        if not res:
            local["no_mail_found"] = 1
        else:
            vlink = res.get("verification_link")
            otp = res.get("otp")
            if otp:
                local["otp_found"] = 1
                update_set["custom_metadata.last_shopee_otp"] = otp
                update_set["custom_metadata.last_shopee_mail_at"] = res.get("received_at")
            if vlink:
                local["link_found"] = 1
                update_set["custom_metadata.last_shopee_verify_link"] = vlink
                act_ok, act_detail, cookies = unlocker.activate_shopee_verification_link(
                    vlink,
                    use_browser=use_browser,
                    proxy_url=proxy,
                )
                if act_ok:
                    local["unlocked_live"] = 1
                    update_set["health_status"] = "LIVE"
                    update_set["custom_metadata.ivs_unlocked_at"] = now_iso
                    update_set["custom_metadata.ivs_unlock_url"] = act_detail
                    if cookies and crypto and any(k in cookies for k in ("SPC_ST", "SPC_EC", "SPC_U", "SPC_F")):
                        c_str = "; ".join(f"{k}={v}" for k, v in cookies.items() if k and v)
                        enc = crypto.encrypt(c_str)
                        update_set["cookie_enc"] = enc
                        update_set["shopee_cookies_enc"] = enc
                elif act_detail == "LINK_EXPIRED":
                    local["link_expired"] = 1
                    update_set["custom_metadata.ivs_last_link_status"] = "LINK_EXPIRED"
                else:
                    update_set["custom_metadata.ivs_last_link_status"] = act_detail[:80]
            elif not otp:
                local["no_mail_found"] = 1

        if not dry_run:
            db.accounts.update_one(
                {"_id": acc["_id"], "status": {"$nin": ["SOLD", "USED"]}},
                {"$set": update_set},
            )
        return local

    with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
        for fut in as_completed([ex.submit(process_one, a) for a in accounts]):
            part = fut.result()
            for k, v in part.items():
                stats[k] += v

    client.close()
    logger.info(
        f"✅ [IvsTokenUnlock] Done: total={stats['total']} | token_active={stats['token_active']} "
        f"| token_expired={stats['token_expired']} | link_found={stats['link_found']} "
        f"| unlocked_live={stats['unlocked_live']} | link_expired={stats['link_expired']} "
        f"| otp_found={stats['otp_found']} | no_mail={stats['no_mail_found']}"
    )
    return stats
