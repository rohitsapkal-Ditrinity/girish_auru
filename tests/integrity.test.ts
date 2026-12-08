import { describe, expect, it } from 'vitest';
import { sealAuditChain } from '@/core/crypto/hashChain';
import { verifyLedgerIntegrity } from '@/domain/integrity';
import { createBlankState, postTransaction } from '@/domain/ledger';

describe('Ledger Integrity Verifier', () => {
  it('passes all 7 integrity invariants on a sealed consistent ledger', async () => {
    const state = createBlankState([{ id: 'O1', name: 'Owner' }]);
    state.accounts.push(
      { id: 'A1', name: 'Cash', type: 'Cash', open: 10_000, status: 'active', created: '2026-12-01' },
      { id: 'A2', name: 'Bank', type: 'Bank account', open: 0, status: 'active', created: '2026-12-01' }
    );

    postTransaction(state, 'O1', {
      key: 't1',
      type: 'income',
      amount: '250',
      date: '2026-12-02',
      dst: 'A1',
      cat: 'Restaurant sales',
      method: 'Cash',
    });

    postTransaction(state, 'O1', {
      key: 't2',
      type: 'transfer',
      amount: '100',
      date: '2026-12-02',
      src: 'A1',
      dst: 'A2',
    });

    await sealAuditChain(state.audit);
    const results = await verifyLedgerIntegrity(state);
    expect(results).toHaveLength(7);
    expect(results.every(([passed]) => passed)).toBe(true);
  });

  it('flags broken transfer netting and missing account references', async () => {
    const state = createBlankState([{ id: 'O1', name: 'Owner' }]);
    state.accounts.push({
      id: 'A1',
      name: 'Cash',
      type: 'Cash',
      open: 0,
      status: 'active',
      created: '2026-12-01',
    });

    state.tx.push({
      id: 'T00001',
      type: 'transfer',
      amt: 5000,
      date: '2026-12-02',
      desc: 'Corrupted transfer',
      cat: '',
      vendor: '',
      method: '',
      src: 'A1',
      dst: 'A_MISSING',
      by: 'O1',
      own: '',
      pers: '',
      ts: '2026-12-02T00:00:00.000Z',
      upd: '2026-12-02T00:00:00.000Z',
      ref: '',
      notes: '',
      rcp: '',
      status: 'posted',
      split: null,
      splitacc: '',
      led: [['A1', -5000]],
    });

    const results = await verifyLedgerIntegrity(state);
    expect(results.some(([passed]) => !passed)).toBe(true);
  });
});
