/**
 * Crypto utilities for Zero Mail
 * Handles decryption of credentials from ruut_email
 */

import crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const AUTH_TAG_LENGTH = 16;
const SALT_LENGTH = 64;
const KEY_LENGTH = 32;
const ITERATIONS = 600000; // Current standard
const LEGACY_ITERATIONS = 100000; // Backward compatibility for existing ruut_email payloads

/**
 * Derive encryption key from shared secret
 */
function deriveKey(secret: string, salt: Buffer): Buffer {
  return crypto.pbkdf2Sync(secret, salt, ITERATIONS, KEY_LENGTH, 'sha512');
}

function deriveKeyWithIterations(secret: string, salt: Buffer, iterations: number): Buffer {
  return crypto.pbkdf2Sync(secret, salt, iterations, KEY_LENGTH, 'sha512');
}

/**
 * Decrypt credentials from ruut_email
 * @param encryptedText - Encrypted string (salt:iv:authTag:ciphertext)
 * @param secret - Shared secret (from SHARED_SECRET env var)
 * @returns Decrypted credentials object
 */
export function decryptCredentials(
  encryptedText: string,
  secret: string,
): { email: string; password: string } {
  const parts = encryptedText.split(':');

  if (parts.length !== 4) {
    throw new Error('Invalid encrypted text format');
  }

  const [saltHex, ivHex, authTagHex, encrypted] = parts;

  // Convert hex to buffers
  const salt = Buffer.from(saltHex, 'hex');
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');

  const attempts = [ITERATIONS, LEGACY_ITERATIONS];

  for (const iterations of attempts) {
    try {
      const key = deriveKeyWithIterations(secret, salt, iterations);
      const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
      decipher.setAuthTag(authTag);

      let decrypted = decipher.update(encrypted, 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      try {
        const parsed = JSON.parse(decrypted);
        if (typeof parsed === 'string') {
          return { email: '', password: parsed };
        }
        if (parsed && typeof parsed.password === 'string') {
          return {
            email: typeof parsed.email === 'string' ? parsed.email : '',
            password: parsed.password,
          };
        }
        throw new Error('Unsupported credential payload');
      } catch {
        return { email: '', password: decrypted };
      }
    } catch (error) {
      continue;
    }
  }

  throw new Error('Failed to decrypt credentials with supported key derivation settings');
}

/**
 * Encode credentials for IMAP connection
 * (email:password in base64)
 */
export function encodeImapCredentials(email: string, password: string): string {
  return Buffer.from(`${email}:${password}`).toString('base64');
}
