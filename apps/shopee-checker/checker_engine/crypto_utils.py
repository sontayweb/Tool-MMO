"""
crypto_utils.py — 100% Wire-Compatible AES-256-GCM Cipher with @arms/shared CryptoService.

Exact wire format from packages/shared/src/crypto.service.ts:
    `{iv_hex}:{auth_tag_hex}:{ciphertext_hex}`
    - Algorithm: AES-256-GCM
    - Key: 32 bytes base64-decoded from ENCRYPTION_KEY_BASE64
    - IV: 12 bytes (24 hex chars)
    - AuthTag: 16 bytes (32 hex chars)
"""
import base64
import hashlib
import os
from typing import Optional

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from checker_engine.arms_config import get_encryption_key_base64


class ArmsCrypto:
    def __init__(self, key_base64: Optional[str] = None):
        raw_b64 = (key_base64 or get_encryption_key_base64() or "").strip()
        if not raw_b64:
            raise ValueError("ENCRYPTION_KEY_BASE64 is required for ArmsCrypto")
        key_bytes = base64.b64decode(raw_b64)
        if len(key_bytes) != 32:
            key_bytes = hashlib.sha256(key_bytes).digest()
        self._aesgcm = AESGCM(key_bytes)

    def encrypt(self, plaintext: str) -> str:
        """Encrypt UTF-8 plaintext into `iv_hex:auth_tag_hex:ciphertext_hex` matching @arms/shared."""
        if not plaintext:
            return ""
        iv = os.urandom(12)
        ct_and_tag = self._aesgcm.encrypt(iv, plaintext.encode("utf-8"), None)
        ciphertext = ct_and_tag[:-16]
        auth_tag = ct_and_tag[-16:]
        return f"{iv.hex()}:{auth_tag.hex()}:{ciphertext.hex()}"

    def decrypt(self, encrypted_str: Optional[str]) -> str:
        """Decrypt `iv_hex:auth_tag_hex:ciphertext_hex` produced by @arms/shared CryptoService."""
        if not encrypted_str or not isinstance(encrypted_str, str):
            return ""
        parts = encrypted_str.strip().split(":")
        if len(parts) != 3:
            return ""
        iv_hex, tag_hex, ct_hex = parts
        try:
            iv = bytes.fromhex(iv_hex)
            auth_tag = bytes.fromhex(tag_hex)
            ciphertext = bytes.fromhex(ct_hex)
            if len(iv) != 12 or len(auth_tag) != 16:
                return ""
            plain = self._aesgcm.decrypt(iv, ciphertext + auth_tag, None)
            return plain.decode("utf-8")
        except Exception:
            return ""

    def safe_decrypt(self, encrypted_str: Optional[str]) -> str:
        """Never raises; returns empty string on invalid/unencrypted values."""
        try:
            return self.decrypt(encrypted_str)
        except Exception:
            return ""


def get_default_crypto() -> Optional[ArmsCrypto]:
    key = get_encryption_key_base64()
    if not key:
        return None
    return ArmsCrypto(key)
