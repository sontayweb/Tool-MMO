"""
crypto_utils.py — 100% Wire-Compatible AES-256-GCM Cipher with @arms/shared CryptoService (V1 + V2 Envelope KMS).

Wire formats supported:
  - V1 Direct AES-256-GCM:
      `{iv_hex}:{auth_tag_hex}:{ciphertext_hex}`
  - V2 Envelope KMS (ARMS-E20):
      `v2:{keyId}:{wIv}.{wTag}.{wDek}:{dIv}:{dTag}:{ciphertext_hex}`
"""
import base64
import hashlib
import json
import os
from typing import Dict, Optional

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from checker_engine.arms_config import get_encryption_key_base64


class ArmsCrypto:
    def __init__(
        self,
        key_base64: Optional[str] = None,
        key_ring_env: Optional[str] = None,
        active_key_id: Optional[str] = None,
    ):
        self._ring: Dict[str, AESGCM] = {}
        raw_b64 = (key_base64 if key_base64 is not None else get_encryption_key_base64()).strip()
        raw_ring = (key_ring_env if key_ring_env is not None else os.getenv("ENCRYPTION_KEY_RING", "")).strip()

        if raw_b64:
            self._ring["k1"] = AESGCM(self._decode_32(raw_b64))
        if raw_ring:
            self._load_ring(raw_ring)

        if not self._ring:
            raise ValueError("ENCRYPTION_KEY_BASE64 is required for ArmsCrypto")

        desired = (active_key_id or os.getenv("ENCRYPTION_ACTIVE_KEY_ID", "")).strip()
        self.active_key_id = desired if desired in self._ring else list(self._ring.keys())[-1]
        self._aesgcm = self._ring[self.active_key_id]

    @staticmethod
    def _decode_32(raw_b64: str) -> bytes:
        key_bytes = base64.b64decode(raw_b64)
        if len(key_bytes) != 32:
            key_bytes = hashlib.sha256(key_bytes).digest()
        return key_bytes

    def _load_ring(self, raw: str) -> None:
        if raw.startswith("{"):
            parsed = json.loads(raw)
            for k_id, b64 in parsed.items():
                if isinstance(b64, str) and b64.strip():
                    self._ring[k_id.strip()] = AESGCM(self._decode_32(b64.strip()))
            return
        for pair in raw.split(","):
            if "=" not in pair:
                continue
            k_id, b64 = pair.split("=", 1)
            if k_id.strip() and b64.strip():
                self._ring[k_id.strip()] = AESGCM(self._decode_32(b64.strip()))

    def encrypt(self, plaintext: str) -> str:
        """Encrypt UTF-8 plaintext into V1 `iv_hex:auth_tag_hex:ciphertext_hex`."""
        if not plaintext:
            return ""
        iv = os.urandom(12)
        ct_and_tag = self._aesgcm.encrypt(iv, plaintext.encode("utf-8"), None)
        ciphertext = ct_and_tag[:-16]
        auth_tag = ct_and_tag[-16:]
        return f"{iv.hex()}:{auth_tag.hex()}:{ciphertext.hex()}"

    def encrypt_envelope(self, plaintext: str) -> str:
        """Encrypt UTF-8 plaintext into V2 Envelope KMS format matching @arms/shared CryptoService."""
        if not plaintext:
            return ""
        dek = os.urandom(32)
        data_iv = os.urandom(12)
        d_ct_tag = AESGCM(dek).encrypt(data_iv, plaintext.encode("utf-8"), None)
        d_ct, d_tag = d_ct_tag[:-16], d_ct_tag[-16:]

        wrap_iv = os.urandom(12)
        w_ct_tag = self._ring[self.active_key_id].encrypt(wrap_iv, dek, None)
        w_dek, w_tag = w_ct_tag[:-16], w_ct_tag[-16:]
        wrapped = f"{wrap_iv.hex()}.{w_tag.hex()}.{w_dek.hex()}"
        return f"v2:{self.active_key_id}:{wrapped}:{data_iv.hex()}:{d_tag.hex()}:{d_ct.hex()}"

    def decrypt(self, encrypted_str: Optional[str]) -> str:
        """Transparently decrypt BOTH V1 (`iv:tag:ct`) and V2 Envelope (`v2:keyId:wrapped:iv:tag:ct`)."""
        if not encrypted_str or not isinstance(encrypted_str, str):
            return ""
        s = encrypted_str.strip()

        if s.startswith("v2:"):
            parts = s.split(":")
            if len(parts) != 6:
                return ""
            _, key_id, wrapped_block, d_iv_hex, d_tag_hex, d_ct_hex = parts
            kek = self._ring.get(key_id)
            if not kek:
                return ""
            w_parts = wrapped_block.split(".")
            if len(w_parts) != 3:
                return ""
            try:
                dek = kek.decrypt(
                    bytes.fromhex(w_parts[0]),
                    bytes.fromhex(w_parts[2]) + bytes.fromhex(w_parts[1]),
                    None,
                )
                plain = AESGCM(dek).decrypt(
                    bytes.fromhex(d_iv_hex),
                    bytes.fromhex(d_ct_hex) + bytes.fromhex(d_tag_hex),
                    None,
                )
                return plain.decode("utf-8")
            except Exception:
                return ""

        parts = s.split(":")
        if len(parts) != 3:
            return ""
        iv_hex, tag_hex, ct_hex = parts
        try:
            iv = bytes.fromhex(iv_hex)
            auth_tag = bytes.fromhex(tag_hex)
            ciphertext = bytes.fromhex(ct_hex)
            if len(iv) != 12 or len(auth_tag) != 16:
                return ""
        except Exception:
            return ""

        candidates = []
        if "k1" in self._ring:
            candidates.append(self._ring["k1"])
        for k_id, cipher in self._ring.items():
            if k_id != "k1":
                candidates.append(cipher)
        for cipher in candidates:
            try:
                plain = cipher.decrypt(iv, ciphertext + auth_tag, None)
                return plain.decode("utf-8")
            except Exception:
                continue
        return ""

    def safe_decrypt(self, encrypted_str: Optional[str]) -> str:
        try:
            return self.decrypt(encrypted_str)
        except Exception:
            return ""


def get_default_crypto() -> Optional[ArmsCrypto]:
    key = get_encryption_key_base64()
    if not key and not os.getenv("ENCRYPTION_KEY_RING"):
        return None
    return ArmsCrypto(key)
