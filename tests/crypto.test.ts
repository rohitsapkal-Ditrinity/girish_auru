import { describe, expect, it } from 'vitest';
import {
  decodeUtf8,
  deriveAesKey,
  encodeUtf8,
  generateRecoveryCode,
  importRawAesKey,
  normalizeRecoveryCode,
  openBytes,
  randomSalt,
  sealBytes,
} from '@/core/crypto/webCrypto';
import { countBrokenAuditLinks, sealAuditChain } from '@/core/crypto/hashChain';
import type { AuditEntry } from '@/domain/types';

describe('WebCrypto & Audit Hash Chain', () => {
  it('seals and opens AES-256-GCM payloads via PBKDF2-derived KEK', async () => {
    const rawDek = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
    const salt = randomSalt();
    const kek = await deriveAesKey('strong-passphrase-123', salt, 10_000);

    const wrapped = await sealBytes(kek, rawDek);
    const unwrapped = await openBytes(kek, wrapped);
    expect(unwrapped).toEqual(rawDek);

    const dek = await importRawAesKey(unwrapped);
    const secret = encodeUtf8(JSON.stringify({ cash: 125000 }));
    const sealed = await sealBytes(dek, secret);
    const opened = decodeUtf8(await openBytes(dek, sealed));
    expect(JSON.parse(opened)).toEqual({ cash: 125000 });
  });

  it('generates formatted 20-character recovery codes and normalizes user input', () => {
    const code = generateRecoveryCode();
    expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/);
    expect(normalizeRecoveryCode(code.toLowerCase())).toHaveLength(20);
  });

  it('seals audit entries in a SHA-256 chain and detects tampering', async () => {
    const entries: AuditEntry[] = [
      {
        ts: '2026-12-01T10:00:00.000Z',
        by: 'O1',
        a: 'account',
        id: 'A1',
        prev: null,
        next: { name: 'Cash', open: 0 },
        why: '',
      },
      {
        ts: '2026-12-01T10:05:00.000Z',
        by: 'O1',
        a: 'create',
        id: 'T00001',
        prev: null,
        next: { type: 'income', amt: 50000 },
        why: '',
      },
    ];

    await sealAuditChain(entries);
    expect(entries[0].h).toHaveLength(64);
    expect(entries[1].h).toHaveLength(64);
    expect(await countBrokenAuditLinks(entries)).toBe(0);

    // Tamper with first entry payload
    entries[0].next = { name: 'Cash', open: 99999 };
    expect(await countBrokenAuditLinks(entries)).toBeGreaterThan(0);
  });
});
