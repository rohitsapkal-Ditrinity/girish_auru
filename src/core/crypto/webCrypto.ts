import { CRYPTO_CONFIG } from '@/config/constants';
import type { SealedPayload } from '@/domain/types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeUtf8(text: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(text) as Uint8Array<ArrayBuffer>;
}

export function decodeUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

export function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < view.length; i += 8192) {
    binary += String.fromCharCode.apply(null, Array.from(view.subarray(i, i + 8192)));
  }
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function randomSalt(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(16)));
}

export async function deriveAesKey(
  password: string,
  saltB64: string,
  iterations: number = CRYPTO_CONFIG.PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encodeUtf8(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: fromBase64(saltB64),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function importRawAesKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function sealBytes(
  key: CryptoKey,
  plaintext: Uint8Array<ArrayBuffer>
): Promise<SealedPayload> {
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return {
    iv: toBase64(iv),
    ct: toBase64(ciphertext),
  };
}

export async function openBytes(
  key: CryptoKey,
  sealed: SealedPayload
): Promise<Uint8Array<ArrayBuffer>> {
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(sealed.iv) },
    key,
    fromBase64(sealed.ct)
  );
  return new Uint8Array(decrypted) as Uint8Array<ArrayBuffer>;
}

export async function sha256Hex(message: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encodeUtf8(message));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function generateRecoveryCode(): string {
  const alphabet = CRYPTO_CONFIG.RECOVERY_ALPHABET;
  const random = crypto.getRandomValues(new Uint8Array(20));
  const chars = [...random].map((x) => alphabet[x % 32]).join('');
  return chars.match(/.{4}/g)?.join('-') ?? chars;
}

export function normalizeRecoveryCode(code: string): string {
  return String(code)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}
