import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  LIMITS,
} from '@/config/constants';
import { parseINRToPaise } from '@/core/utils/format';
import type {
  Account,
  LedgerState,
  Transaction,
  TransactionDraft,
  TransactionType,
  TransactionTypeMeta,
} from './types';
import { isValidIsoDate } from './validation';

/**
 * Metadata for each transaction type:
 * - l: Display label
 * - s: Requires source account
 * - d: Requires destination account
 * - o: Owner-linked transaction
 * - c: Category domain ('i' = income, 'e' = expense)
 * - pers: Allows "Paid personally" by an owner
 */
export const TX_TYPES: Record<TransactionType, TransactionTypeMeta> = {
  income: { l: 'Income', d: 1, c: 'i' },
  expense: { l: 'Expense', s: 1, c: 'e', pers: 1 },
  invest: { l: 'Owner investment', d: 1, o: 1 },
  withdraw: { l: 'Owner withdrawal', s: 1, o: 1 },
  loanin: { l: 'Loan received', d: 1 },
  loanrepay: { l: 'Loan repayment (principal)', s: 1 },
  interest: { l: 'Loan interest', s: 1 },
  transfer: { l: 'Transfer', s: 1, d: 1 },
  refund: { l: 'Refund received', d: 1, c: 'e' },
  reimb: { l: 'Reimbursement to owner', s: 1, o: 1 },
  supplier: { l: 'Supplier payment', s: 1, c: 'e' },
  adjust: { l: 'Adjustment', d: 1 },
  reversal: { l: 'Reversal' },
};

export function createBlankState(owners: { id: string; name: string }[] = []): LedgerState {
  return {
    owners: owners.map((o) => ({ id: o.id, name: o.name })),
    accounts: [],
    tx: [],
    audit: [],
    budgets: {},
    cats: [],
    recon: [],
    seq: 1,
    aid: 1,
    idem: {},
  };
}

export function getOwnerName(state: LedgerState, id: string): string {
  return state.owners.find((o) => o.id === id)?.name ?? '—';
}

export function getAccountName(state: LedgerState, id: string): string {
  return state.accounts.find((a) => a.id === id)?.name ?? '—';
}

export function sumBy<T>(items: readonly T[], selector: (item: T) => number): number {
  return items.reduce((acc, item) => acc + selector(item), 0);
}

export function isOwnerCapitalTx(tx: Transaction, allTx: readonly Transaction[]): boolean {
  if (tx.type === 'invest' || tx.type === 'withdraw') return true;
  if (tx.type === 'reversal' && tx.rev) {
    const orig = allTx.find((x) => x.id === tx.rev);
    return orig ? orig.type === 'invest' || orig.type === 'withdraw' : false;
  }
  return false;
}

/** Raw account balance including owner capital movements (used for physical reconciliation). */
export function getRawAccountBalance(account: Account, allTx: readonly Transaction[]): number {
  return (
    account.open +
    allTx.reduce(
      (sum, tx) =>
        sum + tx.led.filter((line) => line[0] === account.id).reduce((s, l) => s + l[1], 0),
      0
    )
  );
}

/** Operating account balance excluding owner investments and withdrawals. */
export function getOperatingAccountBalance(
  account: Account,
  allTx: readonly Transaction[]
): number {
  return (
    account.open +
    allTx
      .filter((tx) => !isOwnerCapitalTx(tx, allTx))
      .reduce(
        (sum, tx) =>
          sum + tx.led.filter((line) => line[0] === account.id).reduce((s, l) => s + l[1], 0),
        0
      )
  );
}

export function getLiveTransactions(state: LedgerState): Transaction[] {
  return state.tx.filter((t) => t.status === 'posted' && t.type !== 'reversal');
}

export function incomeContribution(tx: Transaction): number {
  return tx.type === 'income' ? tx.amt : 0;
}

/** Net expense impact: expenses + interest + supplier minus refunds. */
export function expenseContribution(tx: Transaction): number {
  if (tx.type === 'expense' || tx.type === 'interest' || tx.type === 'supplier') {
    return tx.amt;
  }
  if (tx.type === 'refund') return -tx.amt;
  return 0;
}

export function paymentMethodAmount(tx: Transaction, side: 'c' | 'u' | 'o'): number {
  if (tx.method === 'Cash+UPI' && tx.split) {
    if (side === 'c') return tx.split.c || 0;
    if (side === 'u') return tx.split.u || 0;
    return 0;
  }
  const method = tx.method || 'Cash';
  if (side === 'c') return method === 'Cash' ? tx.amt : 0;
  if (side === 'u') return method === 'UPI' ? tx.amt : 0;
  return method === 'Cash' || method === 'UPI' ? 0 : tx.amt;
}

export function appendAudit(
  state: LedgerState,
  actorId: string,
  action: string,
  targetId: string,
  prev: Record<string, unknown> | null,
  next: Record<string, unknown> | null,
  why: string = ''
): void {
  state.audit.push({
    ts: new Date().toISOString(),
    by: actorId,
    a: action,
    id: targetId,
    prev,
    next,
    why,
  });
}

export function getAllExpenseCategories(state: LedgerState): string[] {
  return [...Object.values(EXPENSE_CATEGORIES).flat(), ...state.cats];
}

export function postTransaction(
  state: LedgerState,
  actorId: string,
  draft: TransactionDraft
): Transaction {
  const def = TX_TYPES[draft.type];
  if (!def) throw new Error('Invalid type');

  const f: TransactionDraft = { ...draft };
  (['desc', 'vendor', 'ref', 'notes', 'cat', 'method'] as const).forEach((k) => {
    const max = k === 'notes' ? LIMITS.MAX_NOTES_LEN : LIMITS.MAX_TEXT_LEN;
    f[k] = String(f[k] ?? '').slice(0, max);
  });

  if (state.idem[f.key]) {
    throw new Error('Already saved (duplicate submission blocked).');
  }

  const isPersonal = Boolean(def.pers && f.src === 'personal');
  const isSplit =
    f.method === 'Cash+UPI' &&
    ['income', 'expense', 'supplier', 'refund'].includes(f.type);

  let amt = 0;
  let cash = 0;
  let upi = 0;

  if (isSplit) {
    cash = parseINRToPaise(f.cashAmt || '0');
    upi = parseINRToPaise(f.upiAmt || '0');
    if (!cash && !upi) throw new Error('Enter cash and/or UPI amounts.');
    if (isPersonal) {
      throw new Error('Split payments need two accounts, not a personal payment.');
    }
    if (!state.accounts.some((a) => a.id === f.splitacc)) {
      throw new Error('Choose the second account for the split.');
    }
    if ((def.s ? f.src : f.dst) === f.splitacc) {
      throw new Error('The two accounts must be different.');
    }
    amt = cash + upi;
  } else {
    amt = parseINRToPaise(f.amount ?? '');
    if (!amt) throw new Error('Enter a valid amount (up to 2 decimals).');
  }

  if (!isValidIsoDate(f.date)) throw new Error('Pick a valid date.');
  if (amt > LIMITS.MAX_AMOUNT_PAISE) throw new Error('Amount exceeds the ₹10 crore limit.');

  if (def.c) {
    const allowed =
      def.c === 'i' ? INCOME_CATEGORIES : getAllExpenseCategories(state);
    if (!allowed.includes(f.cat ?? '')) {
      throw new Error('Choose a valid category.');
    }
  }

  if (f.own && !state.owners.some((o) => o.id === f.own)) {
    throw new Error('Choose a valid owner.');
  }
  if (def.s && !isPersonal && !state.accounts.some((a) => a.id === f.src)) {
    throw new Error('Choose an account.');
  }
  if (def.d && !state.accounts.some((a) => a.id === f.dst)) {
    throw new Error('Choose a destination account.');
  }
  if (def.s && def.d && f.src === f.dst) {
    throw new Error('Source and destination must differ.');
  }
  if (f.type === 'adjust' && !f.notes) {
    throw new Error('Adjustments need a reason.');
  }

  const now = new Date().toISOString();
  const tx: Transaction = {
    id: 'T' + String(state.seq).padStart(5, '0'),
    type: f.type,
    amt,
    date: f.date,
    desc: f.desc || '',
    cat: f.cat || '',
    vendor: f.vendor || '',
    method: f.method || '',
    src: isPersonal ? '' : f.src || '',
    dst: f.dst || '',
    by: actorId,
    own: def.o ? f.own || actorId : '',
    pers: isPersonal ? f.own || actorId : '',
    ts: now,
    upd: now,
    ref: f.ref || '',
    notes: f.notes || '',
    rcp: f.rcp || '',
    status: 'posted',
    split: isSplit ? { c: cash, u: upi } : null,
    splitacc: isSplit ? f.splitacc || '' : '',
    led: [],
  };

  if (isSplit) {
    const primaryAccount = (def.s ? f.src : f.dst) ?? '';
    const sign = def.s ? -1 : 1;
    tx.led.push([primaryAccount, sign * cash], [f.splitacc ?? '', sign * upi]);
  } else {
    if (def.s && !isPersonal && f.src) tx.led.push([f.src, -amt]);
    if (def.d && f.dst) tx.led.push([f.dst, amt]);
  }

  state.seq++;
  state.idem[f.key] = tx.id;
  state.tx.push(tx);
  appendAudit(state, actorId, 'create', tx.id, null, { type: tx.type, amt }, '');
  return tx;
}

export function findPossibleDuplicate(
  state: LedgerState,
  draft: TransactionDraft
): Transaction | undefined {
  const amt = parseINRToPaise(draft.amount ?? '');
  return getLiveTransactions(state).find(
    (t) =>
      t.amt === amt &&
      t.date === draft.date &&
      t.type === draft.type &&
      t.cat === (draft.cat || '') &&
      t.vendor === (draft.vendor || '') &&
      t.src === (draft.src || '')
  );
}

export function reverseTransaction(
  state: LedgerState,
  actorId: string,
  txId: string,
  reason: string
): void {
  const orig = state.tx.find((t) => t.id === txId);
  if (!orig || orig.status !== 'posted' || orig.type === 'reversal') return;

  const now = new Date().toISOString();
  const reversal: Transaction = {
    ...orig,
    id: 'T' + String(state.seq++).padStart(5, '0'),
    type: 'reversal',
    rev: orig.id,
    by: actorId,
    ts: now,
    upd: now,
    notes: `Reversal of ${orig.id}: ${reason}`,
    status: 'posted',
    led: orig.led.map((l) => [l[0], -l[1]]),
    rcp: '',
  };

  orig.status = 'reversed';
  orig.upd = now;
  state.tx.push(reversal);
  appendAudit(
    state,
    actorId,
    'reverse',
    orig.id,
    { status: 'posted' },
    { status: 'reversed', by: reversal.id },
    reason
  );
}
