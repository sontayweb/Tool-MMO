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
                if resp.status_code == 200:
                    logger.info(f"✅ [IvsUnlocker] Kích hoạt thành công link Shopee: {final_url[:70]}")
                    return True, final_url, cookies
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
                browser = p.chromium.launch(**launch_kwargs)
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
