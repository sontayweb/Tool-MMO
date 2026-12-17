"""
oauth2_mail_client.py — ARMS V2.5 Official Microsoft Graph API Mail Reader & Token Health Client.

Upgraded with multi-platform & HTML anchor intelligence inspired by mmo-automation-suite/outlook-tool/mail_reader.py:
  - Always orders messages by `receivedDateTime desc` (scans Inbox + Other + Junk via `/v1.0/me/messages`).
  - Anti-stale OTP protection via `seen_message_ids`, `received_after_iso`, and optional `unread_only`.
  - HTML `<a href="...">` anchor decoding (unescapes `&amp;` and catches Shopee `"TẠI ĐÂY"` / `shp.ee/dlink`).
  - Multi-platform keyword matching: Shopee, TikTok, Facebook, Instagram, Microsoft, Google, Zalo, Custom.
  - `check_token_health()` for batch OAuth2 token liveness auditing & token rotation (`ARMS-E14`).
"""
import datetime
import html as html_lib
import re
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

import httpx

from checker_engine.logger import get_logger

logger = get_logger()

DEFAULT_CLIENT_ID = "9e5f94bc-e8a4-4e73-b8be-63364c29d753"  # Standard Public Client (Thunderbird)
TOKEN_ENDPOINT = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token"
GRAPH_ENDPOINT = "https://graph.microsoft.com/v1.0/me/messages"
DEFAULT_SCOPE = "offline_access https://graph.microsoft.com/Mail.Read"

PLATFORM_KEYWORDS: Dict[str, List[str]] = {
    "shopee": ["shopee", "security.shopee", "cảnh báo bảo mật", "xác minh", "dlink", "shp.ee", "tại đây"],
    "tiktok": ["tiktok", "tik tok", "xác minh", "verification code", "verify"],
    "microsoft": ["microsoft", "account-security-noreply", "security code", "mã bảo mật", "verify your email"],
    "facebook": ["facebook", "facebookmail", "meta", "fb"],
    "instagram": ["instagram", "ig"],
    "google": ["google", "gmail"],
    "zalo": ["zalo", "zalopay"],
}

# Regex chuẩn bóc tách mã OTP 6 số (ưu tiên ngữ cảnh trước fallback 6 chữ số độc lập)
_OTP_PATTERNS = [
    r'(?:m[aã]\s*[:：\-]\s*)(\d{6})',
    r'(?:code\s*[:：\-]\s*)(\d{6})',
    r'(?:m[aã] x[aá]c (?:minh|nh[aậ]n)\s*[:：]?\s*)(\d{6})',
    r'(?:security code(?:\s+is)?\s*[:：\-]?\s*)(\d{6})',
    r'(?:verification code(?:\s+is)?\s*[:：\-]?\s*)(\d{6})',
    r'(?:otp(?:\s+is)?\s*[:：\-]?\s*)(\d{6})',
    r'\b(\d{6})\b',
]


_IGNORED_FALLBACK_OTPS = {"700000", "100000", "550000", "800000", "000000"}


def extract_otp_from_text(text: str) -> Optional[str]:
    if not text:
        return None
    # Loại bỏ các thẻ HTML & màu hex dạng #123456 trước khi bóc OTP để tránh bắt nhầm mã màu CSS!
    plain = re.sub(r'<style[\s\S]*?</style>', ' ', text, flags=re.IGNORECASE)
    plain = re.sub(r'<[^>]+>', ' ', plain)
    plain = re.sub(r'#[0-9a-fA-F]{6}\b', ' ', plain)
    plain = html_lib.unescape(plain)
    for idx, pattern in enumerate(_OTP_PATTERNS):
        for match in re.finditer(pattern, plain, re.IGNORECASE):
            cand = match.group(1)
            # Với pattern fallback \b(\d{6})\b, bỏ qua mã bưu điện VN (700000 TP.HCM, 100000 HN) & số giả
            if idx == len(_OTP_PATTERNS) - 1 and cand in _IGNORED_FALLBACK_OTPS:
                continue
            return cand
    return None


def extract_all_links(text_or_html: str) -> List[str]:
    """Bóc toàn bộ URL từ cả thẻ `<a href="...">` và plain text, tự động unescape `&amp;`."""
    if not text_or_html:
        return []
    links: List[str] = []

    # 1. Ưu tiên bóc từ href trong HTML anchor tags (bắt link ẩn sau nút "TẠI ĐÂY")
    for href in re.findall(r'href\s*=\s*["\'](https?://[^"\']+)["\']', text_or_html, flags=re.IGNORECASE):
        clean_u = html_lib.unescape(href).strip().rstrip('.,;)]}>')
        if clean_u and clean_u not in links:
            links.append(clean_u)

    # 2. Bóc URL trực tiếp từ plain text
    for u in re.findall(r'https?://[^\s<>"{}|\^~\[\]`\']+', text_or_html):
        clean_u = html_lib.unescape(u).strip().rstrip('.,;)]}>')
        if clean_u and clean_u not in links:
            links.append(clean_u)

    return links


_SHOPEE_NON_VERIFY_TOKENS = (
    "help.shopee",
    "universal-link",
    "/portal",
    "privacy",
    "terms",
    "policy",
    "unsubscribe",
    "cs.shopee",
)
_SHOPEE_VERIFY_TOKENS = (
    "shp.ee/dlink",
    "shopee.vn/dlink",
    "shopee.vn/verify",
    "shopee.vn/account/verify",
    "shopee.vn/account/email",
    "dlink/verify",
)


def extract_shopee_verify_link(text_or_html: str) -> Optional[str]:
    """Bóc tách CHÍNH XÁC link xác minh Shopee dlink / verify (loại bỏ triệt để link CSKH help.shopee.vn)."""
    if not text_or_html:
        return None

    def _is_valid_verify_url(url: str) -> bool:
        low = url.lower()
        if any(bad in low for bad in _SHOPEE_NON_VERIFY_TOKENS):
            return False
        return any(tok in low for tok in _SHOPEE_VERIFY_TOKENS)

    # Ưu tiên thẻ <a> dẫn đúng tới domain xác minh Shopee (KHÔNG bắt link CSKH "tại đây" -> help.shopee.vn!)
    for href, _label in re.findall(
        r'<a[^>]+href\s*=\s*["\'](https?://[^"\']+)["\'][^>]*>([\s\S]*?)</a>',
        text_or_html,
        flags=re.IGNORECASE,
    ):
        clean_u = html_lib.unescape(href).strip().rstrip('.,;)]}>')
        if _is_valid_verify_url(clean_u):
            return clean_u

    for clean_u in extract_all_links(text_or_html):
        if _is_valid_verify_url(clean_u):
            return clean_u
    return None


class OAuth2MailClient:
    def __init__(
        self,
        email: str,
        refresh_token: str,
        client_id: str = DEFAULT_CLIENT_ID,
        timeout_sec: float = 12.0,
        proxy_url: Optional[str] = None,
    ):
        self.email = email.strip()
        self.refresh_token = refresh_token.strip()
        self.client_id = client_id.strip() or DEFAULT_CLIENT_ID
        self.timeout_sec = timeout_sec
        self.proxy_url = proxy_url
        self.access_token: Optional[str] = None
        self.last_refreshed_at: Optional[datetime.datetime] = None

    def _http_client(self) -> httpx.Client:
        kwargs: Dict[str, Any] = {"timeout": self.timeout_sec}
        if self.proxy_url:
            kwargs["proxy"] = self.proxy_url
        return httpx.Client(**kwargs)

    def refresh_access_token(self) -> Tuple[bool, Optional[str], Optional[str], str]:
        """
        Đổi refresh_token lấy access_token mới (kèm refresh_token xoay vòng nếu Microsoft cấp lại).
        Trả về (success, access_token, new_refresh_token, error_msg).
        """
        if not self.refresh_token:
            return False, None, None, "refresh_token_empty"

        data = {
            "client_id": self.client_id,
            "grant_type": "refresh_token",
            "refresh_token": self.refresh_token,
            "scope": DEFAULT_SCOPE,
        }

        try:
            with self._http_client() as client:
                resp = client.post(TOKEN_ENDPOINT, data=data)
                tj = resp.json()

                if resp.status_code == 200 and tj.get("access_token"):
                    self.access_token = tj.get("access_token")
                    new_rt = tj.get("refresh_token")
                    if new_rt:
                        self.refresh_token = new_rt
                    self.last_refreshed_at = datetime.datetime.now()
                    return True, self.access_token, new_rt, "OK"

                err_code = tj.get("error", "token_refresh_failed")
                err_desc = tj.get("error_description", "")
                logger.warning(f"[OAuth2MailClient] Token refresh failed ({self.email}): {err_code} - {err_desc[:100]}")
                return False, None, None, f"{err_code}: {err_desc[:120]}"
        except Exception as e:
            logger.error(f"[OAuth2MailClient] Network error during token refresh ({self.email}): {e}")
            return False, None, None, f"network_error: {e}"

    def check_token_health(self) -> Tuple[bool, str, Optional[str], str]:
        """
        Kiểm tra nhanh sức khỏe OAuth2 token cho Mail Health Checker (ARMS-E14).
        Trả về (is_alive, mail_health_status, rotated_refresh_token, detail).
        """
        ok, at, new_rt, err = self.refresh_access_token()
        if ok and at:
            return True, "TOKEN_ACTIVE", new_rt or self.refresh_token, "OK"
        err_low = (err or "").lower()
        if err_low.startswith("network_error:") or "timeout" in err_low:
            return False, "NETWORK_ERROR", None, err
        return False, "TOKEN_EXPIRED", None, err

    def fetch_recent_messages(
        self,
        top: int = 10,
        unread_only: bool = False,
    ) -> Tuple[bool, List[Dict[str, Any]], str]:
        """
        Gọi Microsoft Graph API lấy danh sách email mới nhất (sắp xếp receivedDateTime desc trên mọi folder).
        """
        if not self.access_token:
            ok, at, _, err = self.refresh_access_token()
            if not ok or not at:
                return False, [], f"auth_failed: {err}"

        params = (
            f"$top={top}"
            "&$orderby=receivedDateTime desc"
            "&$select=id,subject,from,receivedDateTime,isRead,bodyPreview,body"
        )
        if unread_only:
            params += "&$filter=isRead eq false"
        url = f"{GRAPH_ENDPOINT}?{params}"
        headers = {
            "Authorization": f"Bearer {self.access_token}",
            "Accept": "application/json",
        }

        try:
            with self._http_client() as client:
                resp = client.get(url, headers=headers)

                if resp.status_code == 401:
                    logger.info(f"[OAuth2MailClient] Token 401, trying re-refresh for {self.email}...")
                    ok, at, _, err = self.refresh_access_token()
                    if not ok or not at:
                        return False, [], f"token_re_refresh_failed: {err}"
                    headers["Authorization"] = f"Bearer {at}"
                    resp = client.get(url, headers=headers)

                if resp.status_code == 200:
                    msgs = resp.json().get("value", [])
                    return True, msgs, "OK"
                return False, [], f"graph_api_error_http_{resp.status_code}: {resp.text[:120]}"
        except Exception as e:
            return False, [], str(e)

    def read_inbox_and_extract_verification(
        self,
        platform: str = "Shopee",
        max_messages: int = 8,
        unread_only: bool = False,
        seen_message_ids: Optional[Set[str]] = None,
        received_after_iso: Optional[str] = None,
        custom_keywords: Optional[Iterable[str]] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Luồng đọc hòm thư chuẩn V2.5:
        1. Lấy email mới nhất theo `receivedDateTime desc` (Inbox + Other + Junk).
        2. Bỏ qua email đã đọc trước (`seen_message_ids`) hoặc cũ hơn mốc `received_after_iso`.
        3. Lọc theo platform (Shopee / TikTok / Microsoft / Facebook / Custom).
        4. Bóc mã OTP 6 số (chống bắt nhầm hex CSS) và Link xác minh `<a href>` (decode `&amp;`).
        """
        ok, msgs, err = self.fetch_recent_messages(top=max_messages, unread_only=unread_only)
        if not ok or not msgs:
            logger.debug(f"[OAuth2MailClient] No messages or fetch error for {self.email}: {err}")
            return None

        platform_lower = (platform or "shopee").strip().lower()
        keywords = list(PLATFORM_KEYWORDS.get(platform_lower, [platform_lower]))
        if custom_keywords:
            keywords.extend([k.strip().lower() for k in custom_keywords if k and k.strip()])

        for idx, m in enumerate(msgs):
            msg_id = m.get("id", "")
            received_dt = m.get("receivedDateTime", "") or ""

            if seen_message_ids and msg_id and msg_id in seen_message_ids:
                continue
            if received_after_iso and received_dt and received_dt < received_after_iso:
                continue

            subject = m.get("subject", "") or ""
            preview = m.get("bodyPreview", "") or ""
            sender_dict = m.get("from", {}).get("emailAddress", {}) or {}
            sender_name = sender_dict.get("name", "") or ""
            sender_email = sender_dict.get("address", "") or ""
            body_content = m.get("body", {}).get("content", "") or ""

            combined_text = f"{sender_name} {sender_email} {subject} {preview}".lower()
            if not any(kw in combined_text for kw in keywords):
                continue

            otp = (
                extract_otp_from_text(subject)
                or extract_otp_from_text(preview)
                or extract_otp_from_text(body_content)
            )
            full_blob = f"{subject} {preview} {body_content}"
            verification_link = extract_shopee_verify_link(full_blob)
            all_links = extract_all_links(full_blob)

            if otp or verification_link:
                logger.info(
                    f"✅ [OAuth2MailClient] [{self.email}] [{platform}] "
                    f"OTP={otp or 'N/A'} | Link={verification_link[:50] if verification_link else 'N/A'}"
                )
                return {
                    "message_id": msg_id,
                    "received_at": received_dt,
                    "otp": otp or "",
                    "verification_link": verification_link or "",
                    "platform": platform,
                    "email": self.email,
                    "mail_sender": sender_name or sender_email,
                    "mail_subject": subject,
                    "mail_preview": preview[:140],
                    "all_links": all_links[:10],
                    "found_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    "scan_index": idx + 1,
                    "source": "MICROSOFT_GRAPH_API",
                }

        return None
