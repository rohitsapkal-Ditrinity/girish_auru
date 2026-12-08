import { describe, expect, it } from 'vitest';
import { sealAuditChain } from '@/core/crypto/hashChain';
import { verifyLedgerIntegrity } from '@/domain/integrity';
import { createBlankState, postTransaction } from '@/domain/ledger';
import { mergeLedgerStates } from '@/domain/merge';

describe('Multi-Tenant Conflict-Safe State Merge', () => {
  it('merges concurrent transactions from two partner phones without ID collision', async () => {
    const base = createBlankState([
      { id: 'O1', name: 'Partner A' },
      { id: 'O2', name: 'Partner B' },
    ]);
    base.accounts.push({
      id: 'A1',
      name: 'Cash',
      type: 'Cash',
      open: 100_000,
      status: 'active',
      created: '2026-12-01',
    });

    const phoneA = JSON.parse(JSON.stringify(base));
    const phoneB = JSON.parse(JSON.stringify(base));

    // Both phones post an entry offline at the same sequence number T00001
    postTransaction(phoneA, 'O1', {
      key: 'phone-a-1',
      type: 'income',
      amount: '400',
      date: '2026-12-06',
      dst: 'A1',
      cat: 'Restaurant sales',
      method: 'Cash',
    });

    postTransaction(phoneB, 'O2', {
      key: 'phone-b-1',
      type: 'expense',
      amount: '150',
      date: '2026-12-06',
      src: 'A1',
      cat: 'Vegetables',
      method: 'Cash',
    });

    await sealAuditChain(phoneA.audit);
    await sealAuditChain(phoneB.audit);

    // Phone B syncs against Phone A's remote state
    const merged = mergeLedgerStates(phoneB, phoneA);
    await sealAuditChain(merged.audit);

    expect(merged.tx).toHaveLength(2);
    expect(new Set(merged.tx.map((t) => t.id)).size).toBe(2);
    expect(merged.idem['phone-a-1']).toBeDefined();
    expect(merged.idem['phone-b-1']).toBeDefined();
    expect(merged.seq).toBe(3);

    const checks = await verifyLedgerIntegrity(merged);
    expect(checks.every(([passed]) => passed)).toBe(true);
  });
});
