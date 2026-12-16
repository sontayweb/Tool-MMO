"""
test_oauth2_mail_integration.py — Integration and Unit Tests for ARMS-E11 Microsoft Graph API & Token Harvester
"""
import pytest
from checker_engine.oauth2_mail_client import (
    OAuth2MailClient,
    extract_otp_from_text,
    extract_shopee_verify_link
)
from checker_engine.outlook_token_harvester import (
    OutlookTokenHarvester,
    generate_pkce
)

def test_extract_otp_from_various_formats():
    assert extract_otp_from_text("632342 là mã gồm 6 chữ số của bạn") == "632342"
    assert extract_otp_from_text("Mã xác minh của bạn: 889900") == "889900"
    assert extract_otp_from_text("Your verification code is: 123456") == "123456"
    assert extract_otp_from_text("OTP: 456789 dùng để đăng nhập Shopee") == "456789"
    assert extract_otp_from_text("Tin nhắn không chứa số") is None

def test_extract_shopee_verify_link():
    sample_text = 'Vui lòng xác nhận đăng nhập tại https://vn.shp.ee/dlink/AbCdEf123 để tiếp tục.'
    assert extract_shopee_verify_link(sample_text) == "https://vn.shp.ee/dlink/AbCdEf123"

    sample_html = '<a href="https://shopee.vn/verify?token=xyz123">Xác nhận tại đây</a>'
    assert extract_shopee_verify_link(sample_html) == "https://shopee.vn/verify?token=xyz123"

    sample_no_link = "Tài khoản của bạn đã có một đăng nhập mới."
    assert extract_shopee_verify_link(sample_no_link) is None

def test_pkce_generation():
    verifier, challenge = generate_pkce()
    assert len(verifier) >= 43
    assert len(challenge) >= 43
    assert verifier != challenge

def test_oauth2_client_invalid_refresh_token():
    client = OAuth2MailClient(email="test@hotmail.com", refresh_token="invalid_token_test")
    ok, at, new_rt, err = client.refresh_access_token()
    assert ok is False
    assert at is None
    assert "invalid_grant" in err or "failed" in err
