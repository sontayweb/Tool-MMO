import * as crypto from 'crypto';

export interface IKeyRingStatus {
  active_key_id: string;
  key_ids: string[];
  envelope_mode: boolean;
  key_count: number;
}

/**
 * ARMS Enterprise V4.0 Envelope Encryption & KMS Key-Ring Service (ARMS-E20).
 *
 * Supports two wire formats seamlessly:
 *  - V1 (Legacy Direct AES-256-GCM):
 *      `{iv_hex}:{auth_tag_hex}:{ciphertext_hex}`
 *  - V2 (Envelope KMS — random per-record 256-bit DEK wrapped by Master KEK `keyId`):
 *      `v2:{keyId}:{wIv}.{wTag}.{wDek}:{dIv}:{dTag}:{ciphertext_hex}`
 *
 * Key Rotation (`rotateKey` + `rewrapEnvelope`) re-encrypts ONLY the 32-byte DEK under the new KEK
 * in < 1ms without decrypting the underlying payload ciphertext!
 */
export class CryptoService {
  private readonly keyRing: Map<string, Buffer> = new Map();
  private activeKeyId: string;
  private readonly envelopeMode: boolean;

  constructor(keyBase64?: string, keyRingEnv?: string, activeKeyIdEnv?: string) {
    const secret = keyBase64 !== undefined ? keyBase64 : process.env.ENCRYPTION_KEY_BASE64;
    const rawRing = keyRingEnv !== undefined ? keyRingEnv : (process.env.ENCRYPTION_KEY_RING || '');
    const desiredActive = (activeKeyIdEnv || process.env.ENCRYPTION_ACTIVE_KEY_ID || '').trim();

    if (secret) {
      this.keyRing.set('k1', this.decodeKey32(secret, 'k1'));
    }

    if (rawRing && rawRing.trim()) {
      this.loadKeyRing(rawRing.trim());
    }

    if (this.keyRing.size === 0) {
      throw new Error('Encryption key not provided. Set ENCRYPTION_KEY_BASE64 env variable.');
    }

    if (desiredActive && this.keyRing.has(desiredActive)) {
      this.activeKeyId = desiredActive;
    } else {
      const keys = Array.from(this.keyRing.keys());
      this.activeKeyId = keys[keys.length - 1];
    }

    // Enable V2 envelope output automatically when multi-key ring or ENCRYPTION_ENVELOPE_MODE=true is configured
    this.envelopeMode =
      this.keyRing.size > 1 ||
      process.env.ENCRYPTION_ENVELOPE_MODE === 'true';
  }

  private decodeKey32(secret: string, label: string): Buffer {
    try {
      const buf = Buffer.from(secret.trim(), 'base64');
      if (buf.length !== 32) {
        throw new Error(`Encryption key (${label}) must be exactly 32 bytes when decoded. Current size: ${buf.length} bytes.`);
      }
      return buf;
    } catch (err: any) {
      throw new Error(`Failed to decode encryption key (${label}): ${err?.message}`);
    }
  }

  private loadKeyRing(raw: string): void {
    // Accepts JSON `{"k1":"base64","k2":"base64"}` or comma-separated `k1=base64,k2=base64`
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw);
      for (const [kId, b64] of Object.entries(parsed)) {
        if (typeof b64 === 'string' && b64.trim()) {
          this.keyRing.set(kId.trim(), this.decodeKey32(b64, kId));
        }
      }
      return;
    }
    for (const pair of raw.split(',')) {
      const idx = pair.indexOf('=');
      if (idx === -1) continue;
      const kId = pair.slice(0, idx).trim();
      const b64 = pair.slice(idx + 1).trim();
      if (kId && b64) {
        this.keyRing.set(kId, this.decodeKey32(b64, kId));
      }
    }
  }

  private getActiveKey(): Buffer {
    const key = this.keyRing.get(this.activeKeyId);
    if (!key) throw new Error(`Active encryption key "${this.activeKeyId}" not found in key ring.`);
    return key;
  }

  getKeyStatus(): IKeyRingStatus {
    return {
      active_key_id: this.activeKeyId,
      key_ids: Array.from(this.keyRing.keys()),
      envelope_mode: this.envelopeMode,
      key_count: this.keyRing.size
    };
  }

  /**
   * Registers a new Master KEK in memory and makes it the active key (< 1ms rotation).
   */
  rotateKey(newKeyId: string, newKeyBase64: string): IKeyRingStatus {
    const cleanId = (newKeyId || '').trim();
    if (!cleanId || cleanId.includes(':') || cleanId.includes('.')) {
      throw new Error('Invalid keyId for rotation');
    }
    const buf = this.decodeKey32(newKeyBase64, cleanId);
    this.keyRing.set(cleanId, buf);
    this.activeKeyId = cleanId;
    return this.getKeyStatus();
  }

  /**
   * Encrypts plainText using active mode (V1 direct GCM for default single-key, or V2 Envelope KMS when multi-key ring is active).
   */
  encrypt(plainText: string): string {
    if (!plainText) return '';
    if (this.envelopeMode) {
      return this.encryptEnvelope(plainText);
    }
    return this.encryptV1(plainText);
  }

  /**
   * Direct AES-256-GCM (V1): `iv_hex:auth_tag_hex:ciphertext_hex`
   */
  encryptV1(plainText: string): string {
    if (!plainText) return '';
    try {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', this.getActiveKey(), iv);
      let encrypted = cipher.update(plainText, 'utf8', 'hex');
      encrypted += cipher.final('hex');
      const authTag = cipher.getAuthTag().toString('hex');
      return `${iv.toString('hex')}:${authTag}:${encrypted}`;
    } catch (err: any) {
      throw new Error(`Encryption failed: ${err?.message}`);
    }
  }

  /**
   * Envelope KMS AES-256-GCM (V2):
   * Generates a fresh 32-byte Data Encryption Key (DEK), encrypts data with DEK,
   * wraps DEK with Master KEK (`activeKeyId`), and emits `v2:{keyId}:{wrappedDek}:{dIv}:{dTag}:{ct}`.
   */
  encryptEnvelope(plainText: string): string {
    if (!plainText) return '';
    try {
      const kek = this.getActiveKey();
      const dek = crypto.randomBytes(32);

      // 1. Encrypt payload with DEK
      const dataIv = crypto.randomBytes(12);
      const dataCipher = crypto.createCipheriv('aes-256-gcm', dek, dataIv);
      let dataCt = dataCipher.update(plainText, 'utf8', 'hex');
      dataCt += dataCipher.final('hex');
      const dataTag = dataCipher.getAuthTag().toString('hex');

      // 2. Wrap DEK with Master KEK
      const wrapIv = crypto.randomBytes(12);
      const wrapCipher = crypto.createCipheriv('aes-256-gcm', kek, wrapIv);
      const wrappedDekBuf = Buffer.concat([wrapCipher.update(dek), wrapCipher.final()]);
      const wrapTag = wrapCipher.getAuthTag().toString('hex');

      const wrappedBlock = `${wrapIv.toString('hex')}.${wrapTag}.${wrappedDekBuf.toString('hex')}`;
      return `v2:${this.activeKeyId}:${wrappedBlock}:${dataIv.toString('hex')}:${dataTag}:${dataCt}`;
    } catch (err: any) {
      throw new Error(`Envelope encryption failed: ${err?.message}`);
    }
  }

  /**
   * Re-wraps a V2 Envelope ciphertext's DEK to `targetKeyId` (defaults to `activeKeyId`)
   * WITHOUT ever decrypting the payload data!
   */
  rewrapEnvelope(encryptedV2: string, targetKeyId?: string): string {
    if (!encryptedV2 || !encryptedV2.startsWith('v2:')) {
      throw new Error('rewrapEnvelope requires a v2 envelope ciphertext');
    }
    const parts = encryptedV2.split(':');
    if (parts.length !== 6) throw new Error('Invalid v2 envelope format');
    const [, oldKeyId, wrappedBlock, dataIvHex, dataTagHex, dataCtHex] = parts;
    const oldKek = this.keyRing.get(oldKeyId);
    if (!oldKek) throw new Error(`Unknown KEK "${oldKeyId}" in key ring`);

    const destKeyId = targetKeyId || this.activeKeyId;
    const newKek = this.keyRing.get(destKeyId);
    if (!newKek) throw new Error(`Target KEK "${destKeyId}" not found in key ring`);

    const [wIvHex, wTagHex, wDekHex] = wrappedBlock.split('.');
    const unwrap = crypto.createDecipheriv('aes-256-gcm', oldKek, Buffer.from(wIvHex, 'hex'));
    unwrap.setAuthTag(Buffer.from(wTagHex, 'hex'));
    const dek = Buffer.concat([unwrap.update(Buffer.from(wDekHex, 'hex')), unwrap.final()]);

    const newWrapIv = crypto.randomBytes(12);
    const rewrap = crypto.createCipheriv('aes-256-gcm', newKek, newWrapIv);
    const newWrappedDek = Buffer.concat([rewrap.update(dek), rewrap.final()]);
    const newWrapTag = rewrap.getAuthTag().toString('hex');

    const newWrappedBlock = `${newWrapIv.toString('hex')}.${newWrapTag}.${newWrappedDek.toString('hex')}`;
    return `v2:${destKeyId}:${newWrappedBlock}:${dataIvHex}:${dataTagHex}:${dataCtHex}`;
  }

  /**
   * Transparently decrypts BOTH V1 (`iv:tag:ct`) and V2 Envelope (`v2:keyId:wrappedDek:iv:tag:ct`).
   */
  decrypt(encryptedText: string | null | undefined): string {
    if (!encryptedText) return '';
    try {
      if (encryptedText.startsWith('v2:')) {
        const parts = encryptedText.split(':');
        if (parts.length !== 6) {
          throw new Error('Invalid v2 envelope format');
        }
        const [, keyId, wrappedBlock, dataIvHex, dataTagHex, dataCtHex] = parts;
        const kek = this.keyRing.get(keyId);
        if (!kek) {
          throw new Error(`Unknown encryption keyId "${keyId}"`);
        }

        const wParts = wrappedBlock.split('.');
        if (wParts.length !== 3) throw new Error('Invalid wrapped DEK block');
        const unwrap = crypto.createDecipheriv('aes-256-gcm', kek, Buffer.from(wParts[0], 'hex'));
        unwrap.setAuthTag(Buffer.from(wParts[1], 'hex'));
        const dek = Buffer.concat([unwrap.update(Buffer.from(wParts[2], 'hex')), unwrap.final()]);

        const decipher = crypto.createDecipheriv('aes-256-gcm', dek, Buffer.from(dataIvHex, 'hex'));
        decipher.setAuthTag(Buffer.from(dataTagHex, 'hex'));
        let decrypted = decipher.update(dataCtHex, 'hex', 'utf8');
        decrypted += decipher.final('utf8');
        return decrypted;
      }

      // V1 Direct AES-256-GCM
      const parts = encryptedText.split(':');
      if (parts.length !== 3) {
        throw new Error('Invalid encrypted format. Expected iv:authTag:ciphertext');
      }

      const [ivHex, authTagHex, ciphertextHex] = parts;
      const iv = Buffer.from(ivHex, 'hex');
      const authTag = Buffer.from(authTagHex, 'hex');
      if (iv.length !== 12 || authTag.length !== 16) {
        throw new Error('Invalid IV or Auth Tag length');
      }

      // Try k1 first (legacy default), then fallback through any other keys in ring
      const candidateKeys: Buffer[] = [];
      if (this.keyRing.has('k1')) candidateKeys.push(this.keyRing.get('k1')!);
      for (const [kId, buf] of this.keyRing.entries()) {
        if (kId !== 'k1') candidateKeys.push(buf);
      }

      let lastErr: any;
      for (const keyBuf of candidateKeys) {
        try {
          const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, iv);
          decipher.setAuthTag(authTag);
          let decrypted = decipher.update(ciphertextHex, 'hex', 'utf8');
          decrypted += decipher.final('utf8');
          return decrypted;
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr || new Error('Unable to decrypt with any key in ring');
    } catch (err: any) {
      throw new Error(`Decryption failed: ${err?.message}`);
    }
  }
}
