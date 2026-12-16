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
    assert bad["expired"] is True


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
