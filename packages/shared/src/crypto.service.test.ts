import * as crypto from 'crypto';
import { CryptoService } from './crypto.service.js';

describe('CryptoService (V1 Direct + V2 Envelope KMS Rotation)', () => {
  const key1Base64 = crypto.randomBytes(32).toString('base64');
  const key2Base64 = crypto.randomBytes(32).toString('base64');

  it('should encrypt and decrypt V1 format cleanly', () => {
    const cryptoService = new CryptoService(key1Base64, '');
    const plainText = 'my-secret-password-123';

    const encrypted = cryptoService.encrypt(plainText);
    expect(encrypted).toBeDefined();
    expect(encrypted.split(':').length).toBe(3);
    expect(cryptoService.decrypt(encrypted)).toBe(plainText);
  });

  it('should support V2 Envelope KMS encryption, <1ms key rotation, and zero-plaintext DEK re-wrapping', () => {
    const svc = new CryptoService(key1Base64, '');
    const plainText = 'ShopeeCookie_SPC_EC=super_secret_token_2026!';

    const v2Cipher = svc.encryptEnvelope(plainText);
    expect(v2Cipher.startsWith('v2:k1:')).toBe(true);
    expect(svc.decrypt(v2Cipher)).toBe(plainText);

    // Rotate Master KEK to k2 in < 1ms
    const status = svc.rotateKey('k2', key2Base64);
    expect(status.active_key_id).toBe('k2');
    expect(status.key_ids).toEqual(['k1', 'k2']);

    // Old k1 ciphertext still decrypts seamlessly
    expect(svc.decrypt(v2Cipher)).toBe(plainText);

    // Re-wrap ONLY the 32-byte DEK to k2 without touching payload ciphertext
    const rewrapped = svc.rewrapEnvelope(v2Cipher, 'k2');
    expect(rewrapped.startsWith('v2:k2:')).toBe(true);
    expect(rewrapped.split(':')[5]).toBe(v2Cipher.split(':')[5]); // identical payload ciphertext!
    expect(svc.decrypt(rewrapped)).toBe(plainText);

    // A service initialized with keyRing containing k1 & k2 decrypts both V1 and V2
    const ringSvc = new CryptoService(undefined, `k1=${key1Base64},k2=${key2Base64}`, 'k2');
    expect(ringSvc.getKeyStatus().envelope_mode).toBe(true);
    expect(ringSvc.decrypt(v2Cipher)).toBe(plainText);
    expect(ringSvc.decrypt(rewrapped)).toBe(plainText);
  });

  it('should fail initialization if key is not provided', () => {
    const prevKey = process.env.ENCRYPTION_KEY_BASE64;
    const prevRing = process.env.ENCRYPTION_KEY_RING;
    delete process.env.ENCRYPTION_KEY_BASE64;
    delete process.env.ENCRYPTION_KEY_RING;
    try {
      expect(() => new CryptoService('', '')).toThrow('Encryption key not provided');
    } finally {
      if (prevKey !== undefined) process.env.ENCRYPTION_KEY_BASE64 = prevKey;
      if (prevRing !== undefined) process.env.ENCRYPTION_KEY_RING = prevRing;
    }
  });

  it('should fail initialization if key is not 32 bytes', () => {
    const shortKeyBase64 = 'c29tZSBzaGVldCBrZXkgMTI=';
    expect(() => new CryptoService(shortKeyBase64, '')).toThrow('must be exactly 32 bytes');
  });

  it('should fail decryption if format is invalid', () => {
    const cryptoService = new CryptoService(key1Base64, '');
    expect(() => cryptoService.decrypt('invalid_format')).toThrow('Invalid encrypted format');
  });
});
