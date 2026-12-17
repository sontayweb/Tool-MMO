"""
test_ecosystem_v25.py — Comprehensive Unit & Mock-Integration Tests for ARMS V2.5 Python Ecosystem Tools.
Covers:
  - ArmsCrypto AES-256-GCM wire format (`iv_hex:auth_tag_hex:ciphertext_hex`) & arms_config URI parsing
  - ProxyManager V2.5 (`ip:port:user:pass`, 5 VN providers, health quarantine)
  - OAuth2MailClient V2.5 (HTML `<a href>` link unescape, anti-CSS-hex OTP, seen_message_ids & received_after)
  - OutlookTokenHarvester V2.5 (auth code extraction, fast EN/VI/ZH error classification)
  - BatchMailHarvester password decryption priority
  - CookieKeepAlive (`parse_cookie_string`, missing SPC rejection)
  - TikTokHealthChecker (`parse_tiktok_profile_html`: LIVE / DEAD / SOFT_DEAD)
  - ShopeeArmsSyncWorker proxy & order-scan wiring
"""
import base64
import json
import os
import tempfile
from unittest.mock import patch

from checker_engine.arms_config import parse_mongo_db_name
from checker_engine.crypto_utils import ArmsCrypto
from checker_engine.ivs_unlocker import IvsUnlocker
from checker_engine.oauth2_mail_client import (
    OAuth2MailClient,
    extract_all_links,
    extract_otp_from_text,
    extract_shopee_verify_link,
)
from checker_engine.outlook_token_harvester import (
    classify_microsoft_page_error,
    extract_auth_code_from_url,
)
from checker_engine.proxy_manager import ProxyManager, normalize_proxy_line
from batch_mail_harvest import extract_mail_password
from cookie_keepalive import parse_cookie_string, ping_shopee_cookie
from tiktok_health_checker import parse_tiktok_profile_html
from shopee_arms_sync import ShopeeArmsSyncWorker


def test_arms_crypto_wire_format_and_roundtrip():
    key_b64 = base64.b64encode(os.urandom(32)).decode("ascii")
    crypto = ArmsCrypto(key_b64)
    secret = "Pass@Shopee_2026!TiếngViệt"
    enc = crypto.encrypt(secret)
    parts = enc.split(":")
    assert len(parts) == 3
    assert len(parts[0]) == 24  # 12 bytes IV in hex
    assert len(parts[1]) == 32  # 16 bytes GCM auth tag in hex
    assert crypto.decrypt(enc) == secret
    assert crypto.safe_decrypt("not_valid_cipher") == ""
    assert crypto.safe_decrypt(None) == ""

    # V2 Envelope KMS wire format + Multi-Key Ring compatibility (ARMS-E20)
    key2_b64 = base64.b64encode(os.urandom(32)).decode("ascii")
    ring_crypto = ArmsCrypto(key_ring_env=f"k1={key_b64},k2={key2_b64}", active_key_id="k2")
    env_v2 = ring_crypto.encrypt_envelope(secret)
    assert env_v2.startswith("v2:k2:")
    assert len(env_v2.split(":")) == 6
    assert ring_crypto.decrypt(env_v2) == secret
    assert ring_crypto.decrypt(enc) == secret  # Still decrypts V1 k1 cipher seamlessly!


def test_parse_mongo_db_name():
    assert parse_mongo_db_name("mongodb://localhost:27017/arms_v2") == "arms_v2"
    assert parse_mongo_db_name("mongodb://127.0.0.1:27017/arms_v2?retryWrites=true") == "arms_v2"
    assert parse_mongo_db_name("mongodb://localhost:27017/") == "arms_v2"
    assert parse_mongo_db_name("", default_db="arms_test") == "arms_test"


def test_proxy_manager_normalization_providers_and_quarantine():
    assert normalize_proxy_line("118.70.187.141:43658:ZBVtKp:fzYURw") == "http://ZBVtKp:fzYURw@118.70.187.141:43658"
    assert normalize_proxy_line("118.70.187.141:43658") == "http://118.70.187.141:43658"
    assert normalize_proxy_line("socks5://u:p@1.2.3.4:1080") == "socks5://u:p@1.2.3.4:1080"
    assert normalize_proxy_line("# comment") is None

    for provider in ("tmproxy", "shoplike", "wwproxy", "kiotproxy", "tinsoft"):
        assert provider in ProxyManager.PROVIDER_API

    with tempfile.NamedTemporaryFile("w", delete=False, encoding="utf-8", suffix=".txt") as f:
        f.write("10.0.0.1:8080:u1:p1\n10.0.0.2:8080:u2:p2\n")
        tmp_path = f.name

    try:
        pm = ProxyManager(proxies_file=tmp_path, quarantine_threshold=2, quarantine_cooldown_sec=60.0)
        assert len(pm.proxies) == 2
        p1 = pm.get_proxy()
        assert p1 == "http://u1:p1@10.0.0.1:8080"

        # Mark p1 bad twice -> auto-quarantined -> get_proxy must skip p1 and serve p2
        pm.report_result(p1, ok=False, reason="code_89")
        pm.report_result(p1, ok=False, reason="code_89")
        summary = pm.get_health_summary()
        assert summary == {"total": 2, "healthy": 1, "quarantined": 1}
        assert pm.get_proxy() == "http://u2:p2@10.0.0.2:8080"
        assert pm.get_proxy() == "http://u2:p2@10.0.0.2:8080"
    finally:
        os.unlink(tmp_path)


def test_oauth2_mail_html_anchor_unescape_and_anti_stale_otp():
    # CSS hex color #654321 must NOT be extracted as OTP!
    html_body = (
        '<style>body{color:#654321;}</style>'
        '<div style="background:#112233">Vui lòng bấm '
        '<a href="https://vn.shp.ee/dlink/xyz123?a=1&amp;token=abc">TẠI ĐÂY</a> '
        'hoặc nhập mã xác minh: 948271</div>'
    )
    assert extract_otp_from_text(html_body) == "948271"
    link = extract_shopee_verify_link(html_body)
    assert link == "https://vn.shp.ee/dlink/xyz123?a=1&token=abc"
    assert link in extract_all_links(html_body)

    # Anti-stale message_id & received_after filtering
    fake_msgs = [
        {
            "id": "msg_old",
            "receivedDateTime": "2026-12-16T01:00:00Z",
            "subject": "Mã xác minh TikTok",
            "from": {"emailAddress": {"name": "TikTok", "address": "noreply@tiktok.com"}},
            "bodyPreview": "Your verification code is 111222",
            "body": {"content": "Your verification code is 111222"},
        },
        {
            "id": "msg_new",
            "receivedDateTime": "2026-12-16T12:00:00Z",
            "subject": "TikTok verification",
            "from": {"emailAddress": {"name": "TikTok", "address": "noreply@tiktok.com"}},
            "bodyPreview": "Your verification code is 778899",
            "body": {"content": "Your verification code is 778899"},
        },
    ]
    client = OAuth2MailClient(email="test@hotmail.com", refresh_token="dummy")
    with patch.object(client, "fetch_recent_messages", return_value=(True, fake_msgs, "OK")):
        res = client.read_inbox_and_extract_verification(
            platform="TikTok",
            seen_message_ids={"msg_old"},
            received_after_iso="2026-12-16T10:00:00Z",
        )
        assert res is not None
        assert res["message_id"] == "msg_new"
        assert res["otp"] == "778899"


def test_harvester_helpers_auth_code_and_error_classifier():
    assert extract_auth_code_from_url("https://localhost/?code=M.C500_ABC123&state=1") == "M.C500_ABC123"
    assert extract_auth_code_from_url("https://localhost/#code=FRAG_CODE_99") == "FRAG_CODE_99"
    assert extract_auth_code_from_url("https://evil.example/?code=NOPE") is None

    assert classify_microsoft_page_error("Account locked", "Your account has been locked") == "account_locked"
    assert classify_microsoft_page_error("帐户已锁定", "") == "account_locked"
    assert classify_microsoft_page_error("", "That password is incorrect") == "wrong_password"
    assert classify_microsoft_page_error("", "We couldn't find an account with that username") == "account_not_found"
    assert classify_microsoft_page_error("", "Too many requests, try again later") == "too_many_requests"
    assert classify_microsoft_page_error("Permissions requested", "Accept") is None


def test_batch_harvest_extracts_decrypted_email_password_first():
    key_b64 = base64.b64encode(os.urandom(32)).decode("ascii")
    crypto = ArmsCrypto(key_b64)
    acc = {
        "platform": "SHOPEE",
        "email": "user@hotmail.com",
        "email_password_enc": crypto.encrypt("RealMailPass#99"),
        "raw": {"values": ["1", "sp_user", "SpPass", "84900", "WrongShiftedCol"]},
    }
    assert extract_mail_password(acc, crypto) == "RealMailPass#99"


def test_cookie_keepalive_parser_and_guard():
    parsed = parse_cookie_string(".shopee.vn=SPC_F=abcdef123456; SPC_EC=tok_ec_999; csrftoken=csrf_1")
    assert parsed["SPC_F"] == "abcdef123456"
    assert parsed["SPC_EC"] == "tok_ec_999"
    assert parsed["csrftoken"] == "csrf_1"

    bad = ping_shopee_cookie({})
    assert bad["alive"] is False
    assert bad["expired"] is False
    assert bad["no_auth_cookie"] is True

    # SPC_F-only device cookie MUST NOT be treated as expired (prevents false SOFT_DEAD demotion!)
    only_spcf = ping_shopee_cookie({"SPC_F": "abcdef123456"})
    assert only_spcf["alive"] is False
    assert only_spcf["expired"] is False
    assert only_spcf["no_auth_cookie"] is True


def test_tiktok_profile_html_parser():
    live_payload = {
        "__DEFAULT_SCOPE__": {
            "webapp.user-detail": {
                "statusCode": 0,
                "userInfo": {
                    "user": {"nickname": "Shop TT", "secUid": "MS4wLjAB"},
                    "stats": {"followerCount": 1250, "followingCount": 40, "videoCount": 18, "heartCount": 9000},
                },
            }
        }
    }
    live_html = f'<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{json.dumps(live_payload)}</script></html>'
    res_live = parse_tiktok_profile_html(live_html)
    assert res_live["status"] == "LIVE"
    assert res_live["followers"] == 1250
    assert res_live["videos"] == 18

    dead_payload = {"__DEFAULT_SCOPE__": {"webapp.user-detail": {"statusCode": 10221, "statusMsg": "banned"}}}
    dead_html = f'<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{json.dumps(dead_payload)}</script>'
    assert parse_tiktok_profile_html(dead_html)["status"] == "DEAD"

    assert parse_tiktok_profile_html("<html>Please complete captcha verify</html>")["status"] == "SOFT_DEAD"


def test_shopee_sync_worker_accepts_proxy_and_scan_orders():
    with tempfile.NamedTemporaryFile("w", delete=False, encoding="utf-8", suffix=".txt") as f:
        f.write("10.0.0.9:8000:usr:pwd\n")
        tmp_path = f.name
    try:
        w = ShopeeArmsSyncWorker(delay=0.1, concurrency=2, proxy_file=tmp_path, scan_orders=True)
        assert w.proxy_mgr is not None
        assert w.proxy_mgr.get_proxy() == "http://usr:pwd@10.0.0.9:8000"
        assert w.scan_orders is True
    finally:
        os.unlink(tmp_path)


def test_ivs_unlocker_detects_expired_vs_valid_link():
    class FakeResp:
        def __init__(self, status_code, url, text, cookies=None):
            self.status_code = status_code
            self.url = url
            self.text = text
            self.cookies = cookies or {}

    class FakeClient:
        def __init__(self, resp):
            self._resp = resp

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, _url):
            return self._resp

    unlocker = IvsUnlocker()
    with patch("checker_engine.ivs_unlocker.httpx.Client", return_value=FakeClient(
        FakeResp(200, "https://shopee.vn/verify/done", "<html>Xác minh thành công</html>", {"SPC_ST": "st_ok"})
    )):
        ok, detail, cookies = unlocker.activate_shopee_verification_link("https://vn.shp.ee/dlink/test1")
        assert ok is True
        assert "shopee.vn/verify/done" in detail
        assert cookies.get("SPC_ST") == "st_ok"

    with patch("checker_engine.ivs_unlocker.httpx.Client", return_value=FakeClient(
        FakeResp(200, "https://shopee.vn/buyer/login?next=1", "<html>Liên kết đã hết hạn</html>")
    )):
        ok2, detail2, _ = unlocker.activate_shopee_verification_link("https://vn.shp.ee/dlink/old")
        assert ok2 is False
        assert detail2 == "LINK_EXPIRED"

    # Shopee Help Center link must NEVER be counted as a verified unlock
    with patch("checker_engine.ivs_unlocker.httpx.Client", return_value=FakeClient(
        FakeResp(200, "https://help.shopee.vn/portal/4?smtt=9", "<html>Trung tâm trợ giúp</html>")
    )):
        ok3, detail3, _ = unlocker.activate_shopee_verification_link("https://shopee.vn/universal-link?redir=help")
        assert ok3 is False
        assert detail3 == "NOT_VERIFY_LINK"


def test_mail_client_ignores_postal_700000_and_help_shopee_links():
    footer_html = (
        '<p>Liên hệ bộ phận CSKH <a href="https://shopee.vn/universal-link?redir=https%3A%2F%2Fhelp.shopee.vn%2Fportal">tại đây</a>.</p>'
        '<p>Địa chỉ: Quận 1, TP.HCM 700000, Việt Nam</p>'
    )
    assert extract_shopee_verify_link(footer_html) is None
    assert extract_otp_from_text(footer_html) is None


def test_browser_launcher_falls_back_to_chrome_and_edge():
    import asyncio
    from checker_engine.browser_launcher import (
        launch_chromium_async,
        launch_chromium_sync,
        reset_cached_channel,
    )

    reset_cached_channel()
    calls = []

    class FakeChromiumSync:
        def launch(self, **kwargs):
            ch = kwargs.get("channel")
            calls.append(ch)
            if ch != "msedge":
                raise RuntimeError(f"missing {ch}")
            return {"launched_channel": ch}

    class FakePwSync:
        chromium = FakeChromiumSync()

    b1 = launch_chromium_sync(FakePwSync(), headless=True)
    assert b1 == {"launched_channel": "msedge"}
    assert calls == [None, "chrome", "msedge"]

    # Second launch must use cached 'msedge' immediately without retrying None/chrome
    calls.clear()
    b2 = launch_chromium_sync(FakePwSync(), headless=True)
    assert b2 == {"launched_channel": "msedge"}
    assert calls == ["msedge"]

    # Async fallback test -> 'chrome'
    reset_cached_channel()
    async_calls = []

    class FakeChromiumAsync:
        async def launch(self, **kwargs):
            ch = kwargs.get("channel")
            async_calls.append(ch)
            if ch != "chrome":
                raise RuntimeError("not installed")
            return {"launched_async": ch}

    class FakePwAsync:
        chromium = FakeChromiumAsync()

    b3 = asyncio.run(launch_chromium_async(FakePwAsync(), headless=True))
    assert b3 == {"launched_async": "chrome"}
    assert async_calls == [None, "chrome"]
    reset_cached_channel()
