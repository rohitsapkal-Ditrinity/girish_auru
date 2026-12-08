import { describe, expect, it } from 'vitest';
import { formatINR, parseINRToPaise } from '@/core/utils/format';
import { buildJournalEntries } from '@/domain/journal';
import {
  createBlankState,
  expenseContribution,
  getOperatingAccountBalance,
  getRawAccountBalance,
  incomeContribution,
  postTransaction,
  reverseTransaction,
} from '@/domain/ledger';
import type { LedgerState } from '@/domain/types';

function seedLedger(): LedgerState {
  const state = createBlankState([
    { id: 'O1', name: 'Asha' },
    { id: 'O2', name: 'Rohan' },
  ]);
  state.accounts.push(
    { id: 'A1', name: 'Cash', type: 'Cash', open: 100_000, status: 'active', created: '2026-12-01' },
    { id: 'A2', name: 'UPI', type: 'UPI account', open: 50_000, status: 'active', created: '2026-12-01' }
  );
  return state;
}

describe('Ledger Domain & Double-Entry Journal', () => {
  it('formats and parses INR paise values accurately', () => {
    expect(parseINRToPaise('1250.5')).toBe(125050);
    expect(parseINRToPaise('0')).toBe(0);
    expect(parseINRToPaise('-10')).toBe(0);
    expect(formatINR(125050)).toBe('₹1,250.50');
    expect(formatINR(-5000)).toBe('-₹50.00');
  });

  it('posts income, split Cash+UPI expense, personal expense, and reversals', () => {
    const state = seedLedger();

    const incTx = postTransaction(state, 'O1', {
      key: 'k1',
      type: 'income',
      amount: '500.00',
      date: '2026-12-05',
      dst: 'A1',
      cat: 'Restaurant sales',
      method: 'Cash',
    });
    expect(incomeContribution(incTx)).toBe(50_000);

    const expTx = postTransaction(state, 'O1', {
      key: 'k2',
      type: 'expense',
      date: '2026-12-05',
      src: 'A1',
      splitacc: 'A2',
      cashAmt: '100',
      upiAmt: '150',
      cat: 'Vegetables',
      method: 'Cash+UPI',
    });
    expect(expTx.amt).toBe(25_000);
    expect(expenseContribution(expTx)).toBe(25_000);
    expect(expTx.led).toEqual([
      ['A1', -10_000],
      ['A2', -15_000],
    ]);

    // Duplicate idempotency key must throw
    expect(() =>
      postTransaction(state, 'O1', {
        key: 'k2',
        type: 'expense',
        amount: '10',
        date: '2026-12-05',
        src: 'A1',
        cat: 'Vegetables',
      })
    ).toThrow(/duplicate submission/i);

    // Owner investment is included in raw balance but excluded from operating balance
    postTransaction(state, 'O2', {
      key: 'k3',
      type: 'invest',
      amount: '1000',
      date: '2026-12-05',
      dst: 'A1',
      own: 'O2',
    });

    const cashAcct = state.accounts[0];
    expect(getOperatingAccountBalance(cashAcct, state.tx)).toBe(140_000);
    expect(getRawAccountBalance(cashAcct, state.tx)).toBe(240_000);

    // Reverse the split expense and verify journal flips Dr/Cr
    reverseTransaction(state, 'O1', expTx.id, 'Entered wrong bill');
    expect(expTx.status).toBe('reversed');
    expect(getOperatingAccountBalance(cashAcct, state.tx)).toBe(150_000);

    const reversalTx = state.tx.find((t) => t.type === 'reversal')!;
    const revJournal = buildJournalEntries(state, reversalTx);
    expect(revJournal[0][0]).toBe('Cr');
    expect(revJournal[1][0]).toBe('Dr');
  });
});
