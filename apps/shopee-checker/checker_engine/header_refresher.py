"""
Auto Header Pool Refresher — Tự động thu thập headers bảo mật Shopee
bằng cách mở browser Playwright và bắt network request.
"""
import asyncio
import json
import time
from pathlib import Path
from typing import Dict, Optional, Any
from playwright.async_api import async_playwright, Request
from checker_engine.browser_launcher import launch_chromium_async
from checker_engine.config import HEADER_POOL_PATH
from checker_engine.logger import get_logger

logger = get_logger()

class HeaderRefresher:
    def __init__(self, pool_path: str | Path = HEADER_POOL_PATH):
        self.pool_path = Path(pool_path)

    async def capture_one_session(self, label: Optional[str] = None) -> Dict[str, Any]:
        """
        Mở shopee.vn/buyer/login qua Playwright headless.
        Nhập dummy credentials để trigger JavaScript SDK của Shopee sinh headers bảo mật (x-sap-sec, sz-token),
        bắt lấy headers và lưu vào data/header_pool.json.
        """
        label = label or f"Auto_Capture_{time.strftime('%Y%m%d_%H%M%S')}"
        intercepted_headers = {}
        intercepted_cookies = {}
        probe_error_code = None

        try:
            async with async_playwright() as p:
                browser = await launch_chromium_async(
                    p,
                    headless=True,
                    args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"]
                )
                try:
                    clean_ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                    clean_sec_ch_ua = '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"'
                    context = await browser.new_context(
                        viewport={"width": 1366, "height": 768},
                        user_agent=clean_ua,
                        extra_http_headers={
                            "sec-ch-ua": clean_sec_ch_ua,
                            "sec-ch-ua-mobile": "?0",
                            "sec-ch-ua-platform": '"Windows"'
                        }
                    )
                    await context.add_init_script("""
                        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
                        if (navigator.userAgentData) {
                            Object.defineProperty(navigator, 'userAgentData', {
                                get: () => ({
                                    brands: [
                                        { brand: 'Google Chrome', version: '131' },
                                        { brand: 'Chromium', version: '131' },
                                        { brand: 'Not_A Brand', version: '24' }
                                    ],
                                    mobile: false,
                                    platform: 'Windows'
                                })
                            });
                        }
                    """)
                    page = await context.new_page()

                    captured_event = asyncio.Event()

                    # Lắng nghe network requests & responses
                    async def handle_request(request: Request):
                        if "/api/v4/account/" in request.url and request.method == "POST":
                            hdrs = dict(request.headers)
                            if "x-sap-sec" in hdrs or "af-ac-enc-sz-token" in hdrs:
                                intercepted_headers.update(hdrs)
                                cookies = await context.cookies()
                                for c in cookies:
                                    intercepted_cookies[c["name"]] = c["value"]
                                logger.info("[HeaderRefresher] ✅ Đã bắt thành công Security Headers từ Shopee API request!")

                    async def handle_response(response):
                        nonlocal probe_error_code
                        if "/api/v4/account/" in response.url and response.request.method == "POST":
                            try:
                                body = await response.json()
                                probe_error_code = body.get("error")
                            except Exception:
                                pass
                            captured_event.set()

                    page.on("request", handle_request)
                    page.on("response", handle_response)

                    logger.info("[HeaderRefresher] Đang mở https://shopee.vn/buyer/login...")
                    await page.goto("https://shopee.vn/buyer/login", wait_until="domcontentloaded", timeout=25000)
                    await page.wait_for_timeout(2000)

                    # Điền thông tin dummy để kích hoạt nút Đăng nhập (Dùng wait_for thay vì is_visible)
                    try:
                        login_input = page.locator('input[name="loginKey"], input[type="text"]').first
                        await login_input.wait_for(state="visible", timeout=12000)
                        await login_input.click()
                        await login_input.fill(f"probe_{int(time.time())}@gmail.com")
                        await page.wait_for_timeout(400)

                        pass_input = page.locator('input[name="password"], input[type="password"]').first
                        await pass_input.wait_for(state="visible", timeout=8000)
                        await pass_input.click()
                        await pass_input.fill("ProbePassword123!")
                        await page.wait_for_timeout(400)

                        # Gửi phím Enter trực tiếp trên ô password (vượt qua mọi thay đổi class/text nút ĐĂNG NHẬP của Shopee)
                        await pass_input.press("Enter")

                        try:
                            await asyncio.wait_for(captured_event.wait(), timeout=5.0)
                        except asyncio.TimeoutError:
                            try:
                                submit_btn = page.locator('form button, button:has-text("ĐĂNG NHẬP"), button:has-text("Đăng nhập")').first
                                await submit_btn.click(timeout=3000)
                                await asyncio.wait_for(captured_event.wait(), timeout=5.0)
                            except Exception:
                                pass
                    except Exception as ex:
                        logger.debug(f"[HeaderRefresher] Form interaction note: {ex}")

                    # Nếu chưa bắt được từ POST, lấy ít nhất cookies và token trên context
                    if not intercepted_cookies:
                        cookies = await context.cookies()
                        for c in cookies:
                            intercepted_cookies[c["name"]] = c["value"]
                finally:
                    await browser.close()
        except Exception as e:
            logger.error(f"[HeaderRefresher] Lỗi khi chạy Playwright: {e}")
            return {}

        if not intercepted_headers.get("x-sap-sec") and not intercepted_headers.get("af-ac-enc-sz-token"):
            logger.warning("[HeaderRefresher] Phiên Playwright không sinh được x-sap-sec / af-ac-enc-sz-token, bỏ qua lưu rác.")
            return {}

        if probe_error_code == 89:
            logger.warning("[HeaderRefresher] Phiên Playwright bị Shopee trả về mã 89 (Captcha), bỏ qua lưu để không làm bẩn HeaderPool.")
            return {}

        # Xây dựng cookie base string
        cookie_base_str = "; ".join([f"{k}={v}" for k, v in intercepted_cookies.items()])
        raw_sec_ch_ua = intercepted_headers.get(
            "sec-ch-ua",
            '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"'
        ).replace("HeadlessChrome", "Google Chrome")

        new_entry = {
            "idx": int(time.time()),
            "label": label,
            "is_active": True,
            "user_agent": intercepted_headers.get("user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"),
            "sec_ch_ua": raw_sec_ch_ua,
            "af_ac_enc_dat": intercepted_headers.get("af-ac-enc-dat", ""),
            "af_ac_enc_sz_token": intercepted_headers.get("af-ac-enc-sz-token", ""),
            "x_sap_sec": intercepted_headers.get("x-sap-sec", ""),
            "x_csrftoken": intercepted_headers.get("x-csrftoken", intercepted_cookies.get("csrftoken", "")),
            "cookie_csrf_token": intercepted_cookies.get("csrftoken", ""),
            "cookie_shopee_web_unique_ccd": intercepted_cookies.get("shopee_webUnique_ccd", ""),
            "cookie_spc_f": intercepted_cookies.get("SPC_F", ""),
            "cookie_base": cookie_base_str,
            "security_device_fingerprint": intercepted_headers.get("af-ac-enc-sz-token", ""),
            "captured_at": time.strftime("%Y-%m-%dT%H:%M:%SZ")
        }

        # Nạp pool hiện tại và đặt bộ header mới nhất lên ĐẦU danh sách (index 0)
        existing_pool = []
        if self.pool_path.exists():
            try:
                with open(self.pool_path, "r", encoding="utf-8") as f:
                    existing_pool = json.load(f) or []
            except Exception:
                existing_pool = []

        # Dedup & lọc bỏ các entry rỗng token cũ
        existing_pool = [
            h for h in existing_pool
            if isinstance(h, dict)
            and (h.get("x_sap_sec") or h.get("af_ac_enc_sz_token"))
            and h.get("x_sap_sec") != new_entry["x_sap_sec"]
        ]
        existing_pool.insert(0, new_entry)

        tmp_path = self.pool_path.with_suffix(".json.tmp")
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(existing_pool, f, ensure_ascii=False, indent=2)
        tmp_path.replace(self.pool_path)

        logger.info(f"[HeaderRefresher] ✅ Đã lưu bộ header mới ({label}) lên đầu {self.pool_path} (Tổng: {len(existing_pool)} headers)")
        return new_entry
