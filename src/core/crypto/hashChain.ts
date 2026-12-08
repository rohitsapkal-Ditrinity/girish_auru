import type { AuditEntry } from '@/domain/types';
import { sha256Hex } from './webCrypto';

export function serializeAuditPayload(entry: AuditEntry): string {
  return JSON.stringify([
    entry.ts,
    entry.by,
    entry.a,
    entry.id,
    entry.prev,
    entry.next,
    entry.why,
  ]);
}

/** Seals any unhashed audit entries in sequence so each links cryptographically to the previous entry. */
export async function sealAuditChain(audit: AuditEntry[]): Promise<void> {
  let prevHash = '';
  for (const entry of audit) {
    if (!entry.h) {
      entry.h = await sha256Hex(prevHash + serializeAuditPayload(entry));
    }
    prevHash = entry.h;
  }
}

/** Counts entries whose stored hash is missing or fails SHA-256 chain verification. */
export async function countBrokenAuditLinks(audit: AuditEntry[]): Promise<number> {
  let prevHash = '';
  let broken = 0;
  for (const entry of audit) {
    const expected = await sha256Hex(prevHash + serializeAuditPayload(entry));
    if (!entry.h || expected !== entry.h) {
      broken++;
    }
    prevHash = entry.h ?? '';
  }
  return broken;
}
