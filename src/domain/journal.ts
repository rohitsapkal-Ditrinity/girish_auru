import { formatINR } from '@/core/utils/format';
import {
  getAccountName,
  getOwnerName,
  TX_TYPES,
} from './ledger';
import type {
  AuditEntry,
  JournalLine,
  LedgerState,
  Transaction,
} from './types';

export interface HumanizedAuditRecord {
  t: string;
  amt: number | null;
  k: 'in' | 'ex' | 'rv' | '';
  ic: string;
  g: 'tx' | 'rev' | 'acct' | 'sec';
  d: string[];
  j: JournalLine[];
}

type RawLine = ['Dr' | 'Cr', string, number?];

/** Builds double-entry Dr/Cr journal lines for any posted or reversed transaction. */
export function buildJournalEntries(state: LedgerState, tx: Transaction): JournalLine[] {
  const acct = (id: string) => getAccountName(state, id);
  const cat = tx.cat || 'Uncategorised';
  const own = tx.own ? getOwnerName(state, tx.own) : '';
  const pers = tx.pers ? getOwnerName(state, tx.pers) : '';
  const m = tx.amt;

  if (tx.type === 'reversal') {
    const orig = state.tx.find((y) => y.id === tx.rev);
    return orig
      ? buildJournalEntries(state, orig).map(([side, name, amt]) => [
          side === 'Dr' ? 'Cr' : 'Dr',
          name,
          amt,
        ])
      : [];
  }

  let lines: RawLine[];
  switch (tx.type) {
    case 'income':
      lines = tx.split
        ? [
            ['Dr', acct(tx.dst), tx.split.c],
            ['Dr', acct(tx.splitacc), tx.split.u],
            ['Cr', `Income – ${cat}`, m],
          ]
        : [
            ['Dr', acct(tx.dst)],
            ['Cr', `Income – ${cat}`],
          ];
      break;
    case 'expense':
    case 'supplier':
      lines = tx.split
        ? [
            ['Dr', `Expense – ${cat}`, m],
            ['Cr', acct(tx.src), tx.split.c],
            ['Cr', acct(tx.splitacc), tx.split.u],
          ]
        : [
            ['Dr', `Expense – ${cat}`],
            ['Cr', tx.pers ? `Payable to ${pers}` : acct(tx.src)],
          ];
      break;
    case 'interest':
      lines = [
        ['Dr', 'Interest expense'],
        ['Cr', acct(tx.src)],
      ];
      break;
    case 'refund':
      lines = tx.split
        ? [
            ['Dr', acct(tx.dst), tx.split.c],
            ['Dr', acct(tx.splitacc), tx.split.u],
            ['Cr', `Expense – ${cat}`, m],
          ]
        : [
            ['Dr', acct(tx.dst)],
            ['Cr', `Expense – ${cat}`],
          ];
      break;
    case 'invest':
      lines = [
        ['Dr', acct(tx.dst)],
        ['Cr', `Owner capital – ${own}`],
      ];
      break;
    case 'withdraw':
      lines = [
        ['Dr', `Owner drawings – ${own}`],
        ['Cr', acct(tx.src)],
      ];
      break;
    case 'loanin':
      lines = [
        ['Dr', acct(tx.dst)],
        ['Cr', 'Loan payable'],
      ];
      break;
    case 'loanrepay':
      lines = [
        ['Dr', 'Loan payable'],
        ['Cr', acct(tx.src)],
      ];
      break;
    case 'transfer':
      lines = [
        ['Dr', acct(tx.dst)],
        ['Cr', acct(tx.src)],
      ];
      break;
    case 'reimb':
      lines = [
        ['Dr', `Payable to ${own}`],
        ['Cr', acct(tx.src)],
      ];
      break;
    case 'adjust': {
      const line = tx.led[0] ?? [tx.dst, 0];
      const name = acct(line[0]);
      lines =
        line[1] >= 0
          ? [
              ['Dr', name],
              ['Cr', 'Adjustment'],
            ]
          : [
              ['Dr', 'Adjustment'],
              ['Cr', name],
            ];
      break;
    }
    default:
      lines = [];
  }

  return lines.map(([side, name, amt]) => [side, name, amt === undefined ? m : amt]);
}

const UPFLOW_TYPES = new Set(['income', 'invest', 'loanin', 'refund']);

export function formatAuditRecord(state: LedgerState, entry: AuditEntry): HumanizedAuditRecord {
  const tx = state.tx.find((x) => x.id === entry.id);
  const next = (entry.next ?? {}) as Record<string, unknown>;
  const prev = (entry.prev ?? {}) as Record<string, unknown>;

  if (entry.a === 'create') {
    const type = (tx ? tx.type : (next.type as Transaction['type'])) ?? 'expense';
    const label = TX_TYPES[type]?.l ?? 'Entry';
    const details: string[] = [];

    if (tx) {
      details.push(`Transaction date: ${tx.date}${tx.ref ? ` · Reference ${tx.ref}` : ''}`);
      const srcStr = tx.src
        ? getAccountName(state, tx.src)
        : tx.pers
          ? `Paid personally by ${getOwnerName(state, tx.pers)}`
          : '';
      const dstStr = tx.dst ? `${tx.src ? ' → ' : ''}${getAccountName(state, tx.dst)}` : '';
      details.push(`Account: ${srcStr}${dstStr}`);

      if (tx.method) {
        const splitText = tx.split
          ? ` (Cash ${formatINR(tx.split.c)} + UPI ${formatINR(tx.split.u)})`
          : '';
        details.push(`Payment method: ${tx.method}${splitText}`);
      }
      if (tx.cat) details.push(`Category: ${tx.cat}`);
      if (tx.vendor) details.push(`Vendor / customer: ${tx.vendor}`);
      if (tx.desc && tx.desc !== tx.cat) details.push(`Description: ${tx.desc}`);
      if (tx.status === 'reversed') details.push('Status now: REVERSED');
    }

    const isUp = UPFLOW_TYPES.has(type);
    const kind: 'in' | 'ex' | '' = isUp
      ? 'in'
      : type === 'transfer' || type === 'adjust'
        ? ''
        : 'ex';
    const icon = isUp ? '↓' : type === 'transfer' ? '⇄' : type === 'adjust' ? '≈' : '↑';

    return {
      t: `${label} recorded`,
      amt: tx ? tx.amt : ((next.amt as number | undefined) ?? null),
      k: kind,
      ic: icon,
      g: 'tx',
      d: details,
      j: tx ? buildJournalEntries(state, tx) : [],
    };
  }

  if (entry.a === 'reverse') {
    const revTx = state.tx.find((x) => x.id === next.by);
    return {
      t: `Reversed ${entry.id}${tx ? ` (${TX_TYPES[tx.type].l})` : ''}`,
      amt: tx ? tx.amt : null,
      k: 'rv',
      ic: '↺',
      g: 'rev',
      d: [
        'The original entry stays in the books, marked as reversed.',
        `Offsetting entry: ${String(next.by ?? '—')}`,
      ],
      j: revTx ? buildJournalEntries(state, revTx) : [],
    };
  }

  if (entry.a === 'reconcile') {
    const diff = Number(next.diff ?? 0);
    return {
      t: `Reconciled ${getAccountName(state, entry.id)}`,
      amt: diff,
      k: '',
      ic: '≈',
      g: 'acct',
      d: [
        `System balance: ${formatINR(Number(prev.sys ?? 0))}`,
        `Actual balance: ${formatINR(Number(next.act ?? 0))}`,
        `Difference: ${formatINR(diff)}${diff ? '' : ' (matched)'}`,
      ],
      j: [],
    };
  }

  if (entry.a === 'account') {
    return {
      t: `Account created: ${String(next.name ?? entry.id)}`,
      amt: Number(next.open ?? 0),
      k: '',
      ic: '+',
      g: 'acct',
      d: ['Opening balance is not income.'],
      j: [],
    };
  }

  if (entry.a === 'budget') {
    return {
      t: `Monthly budget set: ${entry.id}`,
      amt: Number(next.v ?? 0),
      k: '',
      ic: '%',
      g: 'acct',
      d: [],
      j: [],
    };
  }

  const title =
    entry.a === 'user'
      ? `User added: ${String(next.name ?? entry.id)}`
      : entry.a === 'password'
        ? 'Password changed'
        : entry.a === 'recovery'
          ? 'Recovery key created'
          : entry.a;

  return { t: title, amt: null, k: '', ic: '●', g: 'sec', d: [], j: [] };
}
