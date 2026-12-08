import { today } from '@/core/utils/date';
import { escapeHtml, formatINR, parseINRToPaise } from '@/core/utils/format';
import {
  appendAudit,
  expenseContribution,
  getLiveTransactions,
  incomeContribution,
  sumBy,
} from '@/domain/ledger';
import type { Transaction } from '@/domain/types';
import { exportTransactionsCsv } from '@/services/exportService';
import { commitMutation, store, triggerRender } from '@/state/store';
import { askModal } from '@/ui/components/modal';
import { qs } from '@/ui/helpers/dom';

function reportRow(label: string, amount: number, colorClass = ''): string {
  return `<div class="row"><div>${escapeHtml(label)}</div><div class="a num ${colorClass}">${formatINR(amount)}</div></div>`;
}

export function renderReportsView(): string {
  const { activityFilter: f, state } = store;
  const from = f.from || `${today().slice(0, 8)}01`;
  const to = f.to || today();
  const periodTx = getLiveTransactions(state).filter(
    (t) => t.date >= from && t.date <= to
  );

  const totalIncome = sumBy(periodTx, incomeContribution);
  const totalExpense = sumBy(periodTx, expenseContribution);

  const byCategory: Record<string, number> = {};
  periodTx.forEach((t) => {
    const e = expenseContribution(t);
    if (e && t.cat) byCategory[t.cat] = (byCategory[t.cat] ?? 0) + e;
  });

  const isOperatingCashFlow = (t: Transaction) =>
    !['invest', 'withdraw', 'transfer'].includes(t.type) &&
    !(
      t.type === 'reversal' &&
      ['invest', 'withdraw', 'transfer'].includes(
        state.tx.find((orig) => orig.id === t.rev)?.type ?? ''
      )
    );

  const periodPostings = state.tx
    .filter((t) => t.date >= from && t.date <= to && isOperatingCashFlow(t))
    .flatMap((t) => t.led);
  const cashIn = periodPostings
    .filter((l) => l[1] > 0)
    .reduce((sum, l) => sum + l[1], 0);
  const cashOut = -periodPostings
    .filter((l) => l[1] < 0)
    .reduce((sum, l) => sum + l[1], 0);

  const openingBalance =
    sumBy(state.accounts, (a) => a.open) +
    sumBy(
      state.tx.filter((t) => t.date < from && isOperatingCashFlow(t)),
      (t) => sumBy(t.led, (l) => l[1])
    );

  const liveAll = getLiveTransactions(state);

  return `
    <h2>Reports</h2>
    <div class="card">
      <label>From</label>
      <input type="date" id="rep-from" value="${escapeHtml(from)}">
      <label>To</label>
      <input type="date" id="rep-to" value="${escapeHtml(to)}">
      <button type="button" class="b g" id="rep-csv-btn">Export CSV</button>
    </div>
    <div class="card">
      <h2>Result</h2>
      ${reportRow('Income', totalIncome, 'in')}
      ${reportRow('Expenses (net of refunds)', totalExpense, 'ex')}
      ${reportRow('Net result', totalIncome - totalExpense)}
      ${reportRow(
        'Loans received',
        sumBy(
          periodTx.filter((t) => t.type === 'loanin'),
          (t) => t.amt
        )
      )}
      ${reportRow(
        'Loan principal repaid',
        sumBy(
          periodTx.filter((t) => t.type === 'loanrepay'),
          (t) => t.amt
        )
      )}
      ${reportRow(
        'Loan interest',
        sumBy(
          periodTx.filter((t) => t.type === 'interest'),
          (t) => t.amt
        )
      )}
    </div>
    <div class="card">
      <h2>Cash flow</h2>
      ${reportRow('Opening balance', openingBalance)}
      ${reportRow('Money received', cashIn, 'in')}
      ${reportRow('Money out', cashOut, 'ex')}
      ${reportRow('Closing balance', openingBalance + cashIn - cashOut)}
      <p class="k">Transfers between your own accounts, owner investment and withdrawals are not counted as income or spending.</p>
    </div>
    <div class="card">
      <h2>Owed to owners</h2>
      ${state.owners
        .map((o) => {
          const owed =
            sumBy(
              liveAll.filter((t) => t.pers === o.id),
              (t) => t.amt
            ) -
            sumBy(
              liveAll.filter((t) => t.own === o.id && t.type === 'reimb'),
              (t) => t.amt
            );
          return reportRow(`${o.name} — owed (unreimbursed)`, owed);
        })
        .join('')}
    </div>
    <div class="card">
      <h2>Budgets (this period)</h2>
      ${
        Object.entries(byCategory)
          .sort((a, b) => b[1] - a[1])
          .map(([cat, spent]) => {
            const budget = state.budgets[cat];
            const pct = budget ? Math.round((spent / budget) * 100) : 0;
            const barColor =
              pct >= 100
                ? 'var(--ex)'
                : pct >= 90
                  ? '#d08a3c'
                  : pct >= 75
                    ? 'var(--gold)'
                    : 'var(--in)';
            return `
              <div>${escapeHtml(cat)} <span class="num" style="float:right">${formatINR(spent)}${budget ? ` / ${formatINR(budget)} · ${pct}%` : ''}</span></div>
              <div class="bar"><i style="width:${Math.min(100, budget ? pct : 0)}%;background:${barColor}"></i></div>
            `;
          })
          .join('') || '<p class="k">No expenses in this period.</p>'
      }
      <button type="button" class="b g sm" id="rep-budget-btn">Set a monthly budget</button>
    </div>
  `;
}

export function bindReportsView(root: HTMLElement): void {
  qs<HTMLInputElement>('#rep-from', root)?.addEventListener('change', (e) => {
    store.activityFilter.from = (e.target as HTMLInputElement).value;
    triggerRender();
  });

  qs<HTMLInputElement>('#rep-to', root)?.addEventListener('change', (e) => {
    store.activityFilter.to = (e.target as HTMLInputElement).value;
    triggerRender();
  });

  qs('#rep-csv-btn', root)?.addEventListener('click', () => {
    const from = store.activityFilter.from || `${today().slice(0, 8)}01`;
    const to = store.activityFilter.to || today();
    exportTransactionsCsv(from, to);
  });

  qs('#rep-budget-btn', root)?.addEventListener('click', async () => {
    const res = await askModal(
      'Set monthly budget',
      [
        { label: 'Category (exact name)', type: 'text', placeholder: 'e.g. Vegetables' },
        { label: 'Monthly budget (₹)', type: 'text', placeholder: 'e.g. 25000' },
      ],
      { ok: 'Save budget' }
    );
    if (!Array.isArray(res)) return;
    const cat = res[0].trim();
    const amount = parseINRToPaise(res[1]);
    if (!cat || !amount) return;

    commitMutation(() => {
      store.state.budgets[cat] = amount;
      if (store.user) {
        appendAudit(store.state, store.user.id, 'budget', cat, null, { v: amount });
      }
    });
    triggerRender();
  });
}
