import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';

export function decodeEncryptionKey(value) {
  if (typeof value !== 'string' || !value) return null;
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) return null;
  return key;
}

export class TokenCipher {
  constructor(key) {
    if (!Buffer.isBuffer(key) || key.length !== 32) {
      throw new Error('Swiggy token encryption key must be 32 bytes.');
    }
    this.key = Buffer.from(key);
  }

  encrypt(plaintext, context) {
    if (typeof plaintext !== 'string' || !plaintext || typeof context !== 'string' || !context) {
      throw new Error('A token and encryption context are required.');
    }

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ALGORITHM, this.key, iv);
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final()
    ]);

    return {
      version: 1,
      algorithm: ALGORITHM,
      iv: iv.toString('base64'),
      authTag: cipher.getAuthTag().toString('base64'),
      ciphertext: ciphertext.toString('base64')
    };
  }

  decrypt(envelope, context) {
    if (
      !envelope ||
      envelope.version !== 1 ||
      envelope.algorithm !== ALGORITHM ||
      typeof context !== 'string' ||
      !context
    ) {
      throw new Error('Encrypted token data is invalid.');
    }

    const decipher = crypto.createDecipheriv(
      ALGORITHM,
      this.key,
      Buffer.from(envelope.iv, 'base64')
    );
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final()
    ]).toString('utf8');
  }
}
