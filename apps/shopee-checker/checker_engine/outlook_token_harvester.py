"""
outlook_token_harvester.py — ARMS V2.5 Microsoft OAuth2 Authorization Code + PKCE Token Harvester.

Upgraded by merging proven anti-detect & UI state-machine patterns from:
  - ARMS-E11 PKCE OAuth2 Harvester (Progressive Recovery Chain + Seed OTP)
  - Outlook-Oauth-GetToken-main (`_is_usable_password_input`, `"Use your password"` switcher,
    `#iShowSkip` instant bypass, fast lock/error detection, event-driven code capture, proxy support)
"""
import base64
import hashlib
import secrets
import time
import urllib.parse
from typing import Callable, Optional, Tuple

import httpx
try:
    from patchright.sync_api import sync_playwright
except ImportError:
    from playwright.sync_api import sync_playwright

from checker_engine.logger import get_logger

logger = get_logger()

DEFAULT_CLIENT_ID = "9e5f94bc-e8a4-4e73-b8be-63364c29d753"  # Standard Public Client (Thunderbird)
DEFAULT_REDIRECT_URI = "https://localhost"
DEFAULT_SCOPE = "offline_access https://graph.microsoft.com/Mail.Read"
AUTH_ENDPOINT = "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize"
TOKEN_ENDPOINT = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token"

USE_PASSWORD_TEXTS = (
    "Use your password",
    "Use password instead",
    "Sign in with a password",
    "Other ways to sign in",
    "Sử dụng mật khẩu",
    "Các cách đăng nhập khác",
    "使用密码登录",
    "使用密码",
)

PROTECT_SKIP_TEXTS = (
    "Skip for now",
    "Skip for now (7 days until this is required)",
    "Bỏ qua lúc này",
    "暂时跳过",
)

CONSENT_ACCEPT_SELECTORS = (
    '[data-testid="appConsentPrimaryButton"]',
    '#idBtn_Accept',
    'button:has-text("Accept")',
    'input[value="Accept"]',
    'button:has-text("Đồng ý")',
    'button:has-text("接受")',
)


def generate_pkce() -> Tuple[str, str]:
    """Tạo cặp PKCE code_verifier và code_challenge (S256)."""
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode()
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


def extract_auth_code_from_url(url: str, redirect_uri: str = DEFAULT_REDIRECT_URI) -> Optional[str]:
    """Trích xuất OAuth2 `code=` từ callback URL (query hoặc fragment)."""
    if not url or "code=" not in url:
        return None
    if "localhost" not in url and "127.0.0.1" not in url and redirect_uri not in url:
        return None
    try:
        parsed = urllib.parse.urlparse(url)
        qs = urllib.parse.parse_qs(parsed.query)
        if qs.get("code"):
            return qs["code"][0]
        if parsed.fragment and "code=" in parsed.fragment:
            fqs = urllib.parse.parse_qs(parsed.fragment)
            if fqs.get("code"):
                return fqs["code"][0]
    except Exception:
        pass
    return None


def classify_microsoft_page_error(title: str, body_text: str) -> Optional[str]:
    """Phát hiện sớm các trang lỗi cứng của Microsoft để thoát nhanh (tránh treo timeout)."""
    combined = f"{title or ''} {body_text or ''}".lower()
    if any(k in combined for k in (
        "your account has been locked", "account locked", "tài khoản của bạn đã bị khóa",
        "tài khoản bị khóa", "帐户已锁定", "账户已锁定", "锁定了你的帐户"
    )):
        return "account_locked"
    if any(k in combined for k in (
        "password is incorrect", "that password is incorrect", "sai mật khẩu",
        "mật khẩu không chính xác", "密码不正确", "密码错误"
    )):
        return "wrong_password"
    if any(k in combined for k in (
        "we couldn't find an account", "account doesn't exist", "không tìm thấy tài khoản",
        "找不到此帐户", "找不到该用户"
    )):
        return "account_not_found"
    if any(k in combined for k in (
        "too many requests", "try again later", "quá nhiều yêu cầu", "请求过于频繁", "暂时无法"
    )):
        return "too_many_requests"
    if any(k in combined for k in ("arkose", "funcaptcha", "solve the puzzle", "人机验证")):
        return "captcha_required"
    return None


def _visible(locator, timeout: int = 500) -> bool:
    try:
        return locator.count() > 0 and locator.first.is_visible(timeout=timeout)
    except Exception:
        return False


def _is_usable_password_input(locator) -> bool:
    """
    Loại trừ ô mật khẩu giả bị ẩn của Microsoft (#i0118.moveOffScreen / aria-hidden / tabIndex=-1)
    vốn hay gây lỗi timeout giả trên trang nhập email/proof.
    """
    try:
        if locator.count() <= 0:
            return False
        el = locator.first
        if not el.is_visible(timeout=500):
            return False
        meta = el.evaluate(
            """(el) => ({
                hidden: !!(el.hidden || el.getAttribute('aria-hidden') === 'true'),
                tabIndex: el.tabIndex,
                cls: (el.className && el.className.toString) ? el.className.toString() : '',
                off: (el.classList && el.classList.contains('moveOffScreen')) || false,
                w: el.offsetWidth || 0,
                h: el.offsetHeight || 0
            })"""
        ) or {}
        if meta.get("hidden") or meta.get("off"):
            return False
        cls = (meta.get("cls") or "").lower()
        if "moveoffscreen" in cls or "move-off-screen" in cls:
            return False
        if (meta.get("w") or 0) < 4 or (meta.get("h") or 0) < 4:
            return False
        if meta.get("tabIndex") == -1 and (meta.get("w") or 0) < 20:
            return False
        return True
    except Exception:
        return False


def _find_usable_password_input(page):
    for sel in ('#passwordEntry', 'input[type="password"]:not(.moveOffScreen)', 'input[name="passwd"]'):
        try:
            loc = page.locator(sel)
            for i in range(min(loc.count(), 4)):
                item = loc.nth(i)
                if _is_usable_password_input(item):
                    return item
        except Exception:
            continue
    try:
        loc = page.locator("#i0118")
        if _is_usable_password_input(loc):
            return loc.first
    except Exception:
        pass
    return None


class OutlookTokenHarvester:
    def __init__(
        self,
        client_id: str = DEFAULT_CLIENT_ID,
        redirect_uri: str = DEFAULT_REDIRECT_URI,
        scope: str = DEFAULT_SCOPE,
        timeout_ms: int = 35000,
        max_flow_sec: int = 90,
    ):
        self.client_id = client_id
        self.redirect_uri = redirect_uri
        self.scope = scope
        self.timeout_ms = timeout_ms
        self.max_flow_sec = max_flow_sec

    def _click_use_password(self, page, masked: str) -> bool:
        for text in USE_PASSWORD_TEXTS:
            for loc in (
                page.get_by_role("button", name=text),
                page.get_by_role("link", name=text),
                page.locator(f'span[role="button"]:has-text("{text}")'),
                page.locator(f'a:has-text("{text}")'),
                page.get_by_text(text, exact=False),
            ):
                try:
                    if _visible(loc, timeout=300):
                        loc.first.click(timeout=3500)
                        page.wait_for_timeout(1200)
                        logger.info(f"  🔀 [TokenHarvester] [{masked}] Đã chuyển sang nhập mật khẩu ('{text}')")
                        return True
                except Exception:
                    continue
        return False

    def _click_protect_skip(self, page, masked: str) -> bool:
        """Ưu tiên bấm #iShowSkip ('Skip for now') trên màn hình Help protect your account (mất 1s, không tốn OTP)."""
        try:
            skip_el = page.locator("#iShowSkip")
            if _visible(skip_el, timeout=600):
                skip_el.first.click(timeout=3500)
                page.wait_for_timeout(1200)
                logger.info(f"  ⚡ [TokenHarvester] [{masked}] Đã bỏ qua nhanh Help Protect bằng #iShowSkip!")
                return True
        except Exception:
            pass
        for txt in PROTECT_SKIP_TEXTS:
            try:
                loc = page.get_by_text(txt, exact=False)
                if _visible(loc, timeout=300):
                    loc.first.click(timeout=3500)
                    page.wait_for_timeout(1200)
                    logger.info(f"  ⚡ [TokenHarvester] [{masked}] Đã bỏ qua nhanh Help Protect ('{txt}')!")
                    return True
            except Exception:
                continue
        return False

    def _handle_add_recovery_email(
        self,
        page,
        masked: str,
        recovery_email: str,
        recovery_otp_provider: Optional[Callable[[str], Optional[str]]],
    ) -> bool:
        """Fallback: Nếu Microsoft không cho #iShowSkip, thực hiện Add Email + đón OTP từ Seed Pool."""
        if not recovery_email:
            return False
        try:
            add_btn = page.locator(
                'button:has-text("Add email"), a:has-text("Add email"), input[value*="Add email"]'
            ).first
            if _visible(add_btn, timeout=2500):
                add_btn.click(timeout=4000)
                page.wait_for_timeout(2000)
            else:
                email_rec_pre = page.locator(
                    'input[type="email"], input#floatingLabelInput9, input[name="EmailAddress"], #EmailAddress'
                ).first
                if not _visible(email_rec_pre, timeout=800):
                    page.evaluate("() => { const f = document.querySelector('form'); if (f) f.submit(); }")
                    page.wait_for_timeout(2000)

            email_rec_inp = page.locator(
                'input[type="email"], input#floatingLabelInput9, input[name="EmailAddress"], #EmailAddress'
            ).first
            if not _visible(email_rec_inp, timeout=4000):
                return False

            logger.info(f"  ✏️ [TokenHarvester] [{masked}] Điền recovery email: {recovery_email}")
            email_rec_inp.fill(recovery_email)
            for next_sel in ('#idSubmit_SAOTCS_AddEmail', 'button:has-text("Next")', 'input[type="submit"]', '[data-testid="primaryButton"]'):
                try:
                    b = page.locator(next_sel).first
                    if _visible(b, timeout=600):
                        b.click(timeout=4000)
                        break
                except Exception:
                    continue
            page.wait_for_timeout(3000)

            if recovery_otp_provider:
                logger.info(f"  ⏳ [TokenHarvester] [{masked}] Đón mã OTP từ Seed Pool ({recovery_email})...")
                otp = recovery_otp_provider(recovery_email)
                if otp:
                    logger.info(f"  👉 [TokenHarvester] [{masked}] Nhập OTP recovery ({len(otp)} digits)...")
                    if _visible(page.locator("#codeEntry-0"), timeout=1000):
                        entry0 = page.locator("#codeEntry-0").first
                        entry0.click()
                        page.wait_for_timeout(200)
                        page.keyboard.type(otp, delay=100)
                    else:
                        c_inp = page.locator('#iOttText, input[name="iOttText"], input[type="tel"], input[placeholder*="Code"]').first
                        if _visible(c_inp, timeout=2000):
                            c_inp.fill(otp)
                    page.wait_for_timeout(2500)
                    for btn_t in ("Next", "Done", "Continue", "Tiếp tục", "Hoàn tất"):
                        b = page.locator(f'button:has-text("{btn_t}"), input[value="{btn_t}"], #idSubmit_SAOTCC_AddEmail').first
                        if _visible(b, timeout=600):
                            b.click(timeout=3500)
                            page.wait_for_timeout(2000)
                            break
                    return True
        except Exception as e_rec:
            logger.warning(f"  ⚠️ [TokenHarvester] [{masked}] Lỗi Add Email recovery: {e_rec}")
        return False

    def harvest_refresh_token(
        self,
        email: str,
        password: str,
        headless: bool = True,
        recovery_email: str = "",
        recovery_otp_provider: Optional[Callable[[str], Optional[str]]] = None,
        proxy_url: Optional[str] = None,
    ) -> Tuple[bool, Optional[str], Optional[str], str]:
        """
        Thực hiện luồng OAuth2 Authorization Code + PKCE dạng State-Machine để thu refresh_token.
        Trả về (success, refresh_token, access_token, error_message).
        """
        email = email.strip()
        password = password.strip()
        masked = email[:3] + "***@" + email.split("@")[1] if "@" in email else email

        logger.info(f"▶ [TokenHarvester] Bắt đầu thu OAuth2 Token cho: {masked} (headless={headless}, proxy={bool(proxy_url)})")

        verifier, challenge = generate_pkce()
        auth_params = {
            "client_id": self.client_id,
            "response_type": "code",
            "redirect_uri": self.redirect_uri,
            "scope": self.scope,
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "login_hint": email,
        }
        auth_url = f"{AUTH_ENDPOINT}?{urllib.parse.urlencode(auth_params)}"

        captured_code: Optional[str] = None
        hard_error: Optional[str] = None

        try:
            with sync_playwright() as p:
                launch_kwargs = {
                    "headless": headless,
                    "args": [
                        "--no-sandbox",
                        "--disable-blink-features=AutomationControlled",
                        "--disable-features=WebAuthenticationConditionalUI",
                        "--disable-save-password-bubble",
                        "--disable-password-manager-reauthentication",
                    ],
                }
                if proxy_url:
                    launch_kwargs["proxy"] = {"server": proxy_url}

                from checker_engine.browser_launcher import launch_chromium_sync

                browser = launch_chromium_sync(p, **launch_kwargs)
                try:
                    context = browser.new_context(
                        user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                        viewport={"width": 1280, "height": 800},
                    )
                    page = context.new_page()

                    def check_for_code(url: str):
                        nonlocal captured_code
                        if not captured_code:
                            code = extract_auth_code_from_url(url, self.redirect_uri)
                            if code:
                                captured_code = code
                                logger.info(f"  🎉 [TokenHarvester] [{masked}] Bắt thành công Authorization Code ({len(code)} chars)")

                    page.on("request", lambda req: check_for_code(req.url))
                    page.on("framenavigated", lambda frame: check_for_code(frame.url))

                    page.goto(auth_url, wait_until="domcontentloaded", timeout=self.timeout_ms)

                    email_submitted = False
                    password_submitted = False
                    recovery_attempted = False
                    deadline = time.time() + self.max_flow_sec

                    while time.time() < deadline:
                        check_for_code(page.url)
                        if captured_code:
                            break

                        title_txt = ""
                        body_txt = ""
                        try:
                            h_loc = page.locator('[data-testid="title"], h1, [role="heading"]').first
                            if h_loc.count() > 0:
                                title_txt = (h_loc.inner_text(timeout=400) or "").strip()
                        except Exception:
                            pass
                        try:
                            body_txt = (page.inner_text("body", timeout=800) or "")[:1200]
                        except Exception:
                            pass

                        # 0. Kiểm tra lỗi cứng thoát sớm (Account Locked / Wrong Pass / Not Found / Captcha)
                        detected_err = classify_microsoft_page_error(title_txt, body_txt)
                        if detected_err:
                            hard_error = detected_err
                            logger.warning(f"  ⛔ [TokenHarvester] [{masked}] Phát hiện lỗi cứng: {detected_err}")
                            break

                        body_low = body_txt.lower()

                        # 1. Nếu bị đẩy sang màn hình xác minh email phụ ("Verify your email" / @smvmail) -> bấm "Use your password"
                        if (
                            "verify your email" in body_low
                            or "send code" in body_low
                            or "验证你的电子邮件" in body_txt
                            or _visible(page.locator("#proof-confirmation-email-input"), timeout=200)
                        ):
                            if self._click_use_password(page, masked):
                                password_submitted = False
                                continue

                        # 2. Ô mật khẩu thực sự khả dụng (bỏ qua #i0118 moveOffScreen)
                        pwd_el = _find_usable_password_input(page)
                        if pwd_el is not None and not password_submitted:
                            try:
                                pwd_el.fill(password, timeout=6000)
                            except Exception:
                                pwd_el.click(timeout=2500, force=True)
                                pwd_el.fill(password, timeout=6000)
                            page.wait_for_timeout(250)
                            for submit_fn in (
                                lambda: page.locator('[data-testid="primaryButton"]').first.click(timeout=3000),
                                lambda: page.locator("#idSIButton9").click(timeout=3000),
                                lambda: page.locator('button[type="submit"], input[type="submit"]').first.click(timeout=3000),
                                lambda: page.keyboard.press("Enter"),
                            ):
                                try:
                                    submit_fn()
                                    break
                                except Exception:
                                    continue
                            password_submitted = True
                            page.wait_for_timeout(1500)
                            continue

                        # 3. Ô nhập Email (nếu chưa pre-fill)
                        if not email_submitted:
                            email_inp = page.locator('#i0116, input[name="loginfmt"], input[type="email"]').first
                            if _visible(email_inp, timeout=500):
                                email_inp.fill(email)
                                page.wait_for_timeout(200)
                                for sub_sel in ('#idSIButton9', '[data-testid="primaryButton"]', 'button[type="submit"]', 'input[type="submit"]'):
                                    try:
                                        btn = page.locator(sub_sel).first
                                        if _visible(btn, timeout=400):
                                            btn.click(timeout=3000)
                                            break
                                    except Exception:
                                        continue
                                email_submitted = True
                                page.wait_for_timeout(1200)
                                continue
                            if self._click_use_password(page, masked):
                                continue

                        # 4. Màn hình "Help us protect your account" -> ƯU TIÊN #iShowSkip, fallback Add Email
                        is_protect_page = (
                            "interrupt/credentialaction" in (page.url or "").lower()
                            or "help us protect" in body_low
                            or "help protect your account" in body_low
                            or _visible(page.locator("#iShowSkip"), timeout=250)
                            or _visible(page.locator("#EmailAddress"), timeout=250)
                        )
                        if is_protect_page:
                            if self._click_protect_skip(page, masked):
                                continue
                            if not recovery_attempted and recovery_email:
                                recovery_attempted = True
                                if self._handle_add_recovery_email(page, masked, recovery_email, recovery_otp_provider):
                                    continue

                        # 5. Màn hình KMSI ("Stay signed in?") -> Bấm No / Yes để đi tiếp
                        if any(k in body_low for k in ("stay signed in", "duy trì đăng nhập", "保持登录")):
                            for sel in ('[data-testid="secondaryButton"]', '#idBtn_Back', '#idSIButton9', 'button:has-text("No")', 'button:has-text("Yes")'):
                                try:
                                    b = page.locator(sel).first
                                    if _visible(b, timeout=300):
                                        b.click(timeout=3000)
                                        page.wait_for_timeout(800)
                                        break
                                except Exception:
                                    continue
                            continue

                        # 6. Màn hình Consent ("Accept" / "Yes" / "Đồng ý")
                        clicked_consent = False
                        for sel in CONSENT_ACCEPT_SELECTORS:
                            try:
                                b = page.locator(sel).first
                                if _visible(b, timeout=300):
                                    b.click(timeout=4000)
                                    logger.info(f"  👉 [TokenHarvester] [{masked}] Bấm Consent ({sel})")
                                    page.wait_for_timeout(1200)
                                    clicked_consent = True
                                    break
                            except Exception:
                                continue
                        if clicked_consent:
                            continue

                        # 7. Màn hình Privacy Notice / OK / Continue
                        if any(k in body_low for k in ("privacy", "quyền riêng tư", "permissions requested", "let this app access")):
                            for sel in ('[data-testid="primaryButton"]', 'button:has-text("Yes")', 'button:has-text("OK")', 'button:has-text("Continue")', 'input[value="Yes"]'):
                                try:
                                    b = page.locator(sel).first
                                    if _visible(b, timeout=300):
                                        b.click(timeout=3000)
                                        page.wait_for_timeout(1000)
                                        break
                                except Exception:
                                    continue

                        page.wait_for_timeout(350)

                    check_for_code(page.url)
                finally:
                    browser.close()

        except Exception as e:
            logger.error(f"[TokenHarvester] Lỗi ngoại lệ ({masked}): {e}")
            return False, None, None, str(e)

        if hard_error:
            return False, None, None, hard_error
        if not captured_code:
            return False, None, None, "failed_to_capture_auth_code"

        # 8. Đổi Authorization Code lấy refresh_token & access_token qua PKCE
        try:
            client_kwargs = {"timeout": 20}
            if proxy_url:
                client_kwargs["proxy"] = proxy_url
            with httpx.Client(**client_kwargs) as client:
                resp = client.post(
                    TOKEN_ENDPOINT,
                    data={
                        "client_id": self.client_id,
                        "grant_type": "authorization_code",
                        "code": captured_code,
                        "redirect_uri": self.redirect_uri,
                        "code_verifier": verifier,
                        "scope": self.scope,
                    },
                )
                tj = resp.json()
                if resp.status_code == 200 and tj.get("refresh_token"):
                    rt = tj["refresh_token"]
                    at = tj.get("access_token")
                    logger.info(f"✅ [TokenHarvester] Thu thành công refresh_token cho {masked} (len={len(rt)})")
                    return True, rt, at, "OK"
                err_msg = tj.get("error_description", tj.get("error", "token_exchange_failed"))
                logger.warning(f"[TokenHarvester] Token exchange error ({masked}): {err_msg[:120]}")
                return False, None, None, f"token_exchange_failed: {err_msg[:100]}"
        except Exception as e:
            return False, None, None, f"network_error_token_endpoint: {e}"
