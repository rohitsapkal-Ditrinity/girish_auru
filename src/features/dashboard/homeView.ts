import { monthKey, today } from '@/core/utils/date';
import { escapeHtml, formatINR, generateUuid } from '@/core/utils/format';
import {
  appendAudit,
  expenseContribution,
  getLiveTransactions,
  getOperatingAccountBalance,
  incomeContribution,
  paymentMethodAmount,
  sumBy,
} from '@/domain/ledger';
import type { TransactionType } from '@/domain/types';
import { bindReversalButtons, renderTransactionRow } from '@/features/shared/txRow';
import { commitMutation, store, triggerRender } from '@/state/store';
import { qs, qsa } from '@/ui/helpers/dom';

const QUICK_ACTIONS: ReadonlyArray<[type: TransactionType, label: string, glyph: string]> = [
  ['expense', 'Expense', '↑'],
  ['income', 'Income', '↓'],
  ['invest', 'Invest', '+'],
  ['transfer', 'Transfer', '⇄'],
  ['loanin', 'Loan', '◇'],
  ['withdraw', 'Withdraw', '←'],
  ['supplier', 'Supplier', '▤'],
];

function buildMonthlyBuckets(from: string, to: string): string[] {
  const months: string[] = [];
  if (from && to) {
    let [y, m] = from.split('-').map(Number);
    const [y2, m2] = to.split('-').map(Number);
    let guard = 0;
    while ((y < y2 || (y === y2 && m <= m2)) && guard < 12) {
      months.push(`${y}-${String(m).padStart(2, '0')}`);
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
      guard++;
    }
    return months;
  }

  const base = new Date();
  base.setDate(1);
  for (let i = 5; i >= 0; i--) {
    const d = new Date(base);
    d.setMonth(base.getMonth() - i);
    months.push(d.toISOString().slice(0, 7));
  }
  return months;
}

export function renderHomeView(): string {
  const { homeFilter, state } = store;
  const allLive = getLiveTransactions(state);
  const filtered = allLive.filter(
    (t) =>
      (!homeFilter.from || t.date >= homeFilter.from) &&
      (!homeFilter.to || t.date <= homeFilter.to)
  );

  const cashAvailable = sumBy(state.accounts, (a) => getOperatingAccountBalance(a, state.tx));
  const totalIncome = sumBy(filtered, incomeContribution);
  const totalExpense = sumBy(filtered, expenseContribution);
  const investments = sumBy(
    filtered.filter((t) => t.type === 'invest'),
    (t) => t.amt
  );
  const withdrawals = sumBy(
    filtered.filter((t) => t.type === 'withdraw'),
    (t) => t.amt
  );
  const loans =
    sumBy(
      filtered.filter((t) => t.type === 'loanin'),
      (t) => t.amt
    ) -
    sumBy(
      filtered.filter((t) => t.type === 'loanrepay'),
      (t) => t.amt
    );
  const owed =
    sumBy(
      filtered.filter((t) => Boolean(t.pers)),
      (t) => t.amt
    ) -
    sumBy(
      filtered.filter((t) => t.type === 'reimb'),
      (t) => t.amt
    );

  const months = buildMonthlyBuckets(homeFilter.from, homeFilter.to);
  const maxBar = Math.max(
    1,
    ...months.map((m) =>
      Math.max(
        sumBy(
          filtered.filter((t) => monthKey(t.date) === m),
          incomeContribution
        ),
        sumBy(
          filtered.filter((t) => monthKey(t.date) === m),
          expenseContribution
        )
      )
    )
  );

  const categoryTotals: Record<string, number> = {};
  filtered.forEach((t) => {
    const e = expenseContribution(t);
    if (e && t.cat) categoryTotals[t.cat] = (categoryTotals[t.cat] ?? 0) + e;
  });
  const topCategories = Object.entries(categoryTotals)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  const inflows = filtered.filter((t) => t.type === 'income' || t.type === 'refund');
  const outflows = filtered.filter(
    (t) => t.type === 'expense' || t.type === 'supplier' || t.type === 'interest'
  );

  const filterCard = `
    <div class="card noprint">
      <div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap">
        <div style="flex:1;min-width:130px">
          <label>From</label>
          <input type="date" id="hf-from" value="${escapeHtml(homeFilter.from)}">
        </div>
        <div style="flex:1;min-width:130px">
          <label>To</label>
          <input type="date" id="hf-to" value="${escapeHtml(homeFilter.to)}">
        </div>
        <button type="button" class="b g sm" id="hf-clear">All time</button>
      </div>
      <div class="k" style="margin-top:6px">
        ${
          homeFilter.from || homeFilter.to
            ? `Showing ${escapeHtml(homeFilter.from || 'beginning')} → ${escapeHtml(homeFilter.to || 'today')}`
            : 'Showing all dates · investment excluded from total money'
        }
      </div>
    </div>
  `;

  const paymentRows: Array<[string, number, string]> = [
    ['Cash received', sumBy(inflows, (t) => paymentMethodAmount(t, 'c')), 'in'],
    ['UPI / online received', sumBy(inflows, (t) => paymentMethodAmount(t, 'u')), 'in'],
    ['Cash spent', sumBy(outflows, (t) => paymentMethodAmount(t, 'c')), 'ex'],
    ['UPI / online spent', sumBy(outflows, (t) => paymentMethodAmount(t, 'u')), 'ex'],
    ['Other methods received', sumBy(inflows, (t) => paymentMethodAmount(t, 'o')), ''],
    ['Other methods spent', sumBy(outflows, (t) => paymentMethodAmount(t, 'o')), ''],
  ];

  const paymentCard = `
    <div class="card">
      <h2>Payment methods</h2>
      ${paymentRows
        .map(
          ([label, val, cls]) =>
            `<div class="row"><div class="d">${label}</div><div class="a num ${cls}">${formatINR(val)}</div></div>`
        )
        .join('')}
    </div>
  `;

  const accountsHtml = state.accounts.length
    ? state.accounts
        .map(
          (a) =>
            `<div class="row"><div>${escapeHtml(a.name)}</div><div class="a num">${formatINR(getOperatingAccountBalance(a, state.tx))}</div></div>`
        )
        .join('')
    : '<button type="button" class="b" id="quick-cash-btn">Create a Cash account</button>';

  const byPerson = state.owners.map((o) => {
    const mine = filtered.filter((t) => t.by === o.id);
    return `<div class="row"><div class="d"><b>${escapeHtml(o.name)}</b><br><span class="k">${mine.length} entries</span></div><div class="a num"><span class="in">${formatINR(sumBy(mine, incomeContribution))}</span> in<br><span class="ex">${formatINR(sumBy(mine, expenseContribution))}</span> out</div></div>`;
  }).join('');
  const whoCard = state.owners.length > 1
    ? `<div class="card"><h2>Who did what</h2>${byPerson}</div>`
    : '';

  return `
    ${filterCard}
    <div class="card hero">
      <small>Total money available (cash, not profit · investments excluded)</small>
      <div class="big num">${formatINR(cashAvailable)}</div>
    </div>
    <div class="qa">
      ${QUICK_ACTIONS.map(
        ([type, label, glyph]) =>
          `<button type="button" data-quick-add="${type}"><b>${glyph}</b>${label}</button>`
      ).join('')}
    </div>
    <div class="grid">
      <div class="card"><div class="k">Income</div><div class="v in num">${formatINR(totalIncome)}</div></div>
      <div class="card"><div class="k">Expenses</div><div class="v ex num">${formatINR(totalExpense)}</div></div>
      <div class="card"><div class="k">Estimated profit / loss</div><div class="v num">${formatINR(totalIncome - totalExpense)}</div></div>
      <div class="card"><div class="k">Net operating cash</div><div class="v num">${formatINR(totalIncome - totalExpense)}</div></div>
      <div class="card"><div class="k">Owner investments</div><div class="v num">${formatINR(investments)}</div></div>
      <div class="card"><div class="k">Owner withdrawals</div><div class="v num">${formatINR(withdrawals)}</div></div>
      <div class="card"><div class="k">Outstanding loans</div><div class="v num">${formatINR(loans)}</div></div>
      <div class="card"><div class="k">Owed to owners</div><div class="v num">${formatINR(owed)}</div></div>
    </div>
    <div class="card" style="margin-top:12px">
      <h2>Income vs expenses</h2>
      <div class="cols">
        ${months
          .map((m) => {
            const incHeight =
              (sumBy(
                filtered.filter((t) => monthKey(t.date) === m),
                incomeContribution
              ) /
                maxBar) *
              100;
            const expHeight =
              (sumBy(
                filtered.filter((t) => monthKey(t.date) === m),
                expenseContribution
              ) /
                maxBar) *
              100;
            return `<div title="${m}"><i style="height:${incHeight}%;background:var(--in)"></i><i style="height:${expHeight}%;background:var(--ex)"></i></div>`;
          })
          .join('')}
      </div>
      <div class="cols" style="height:auto;margin-top:4px">
        ${months.map((m) => `<div style="height:auto">${m.slice(5)}</div>`).join('')}
      </div>
    </div>
    ${whoCard}
    ${paymentCard}
    <div class="card">
      <h2>Top expense categories</h2>
      ${
        topCategories.length
          ? topCategories
              .map(
                ([cat, val]) =>
                  `<div>${escapeHtml(cat)} <span class="num" style="float:right">${formatINR(val)}</span></div><div class="bar"><i style="width:${(val / topCategories[0][1]) * 100}%;background:var(--gold)"></i></div>`
              )
              .join('')
          : '<p class="k">No expenses yet.</p>'
      }
    </div>
    <div class="card">
      <h2>Account balances (investments excluded)</h2>
      ${accountsHtml}
    </div>
    <div class="card">
      <h2>Recent</h2>
      ${filtered.slice(-6).reverse().map(renderTransactionRow).join('') || '<p class="k">Nothing recorded yet.</p>'}
    </div>
  `;
}

export function bindHomeView(root: HTMLElement): void {

  qs<HTMLInputElement>('#hf-from', root)?.addEventListener('change', (e) => {
    store.homeFilter.from = (e.target as HTMLInputElement).value;
    triggerRender();
  });

  qs<HTMLInputElement>('#hf-to', root)?.addEventListener('change', (e) => {
    store.homeFilter.to = (e.target as HTMLInputElement).value;
    triggerRender();
  });

  qs('#hf-clear', root)?.addEventListener('click', () => {
    store.homeFilter.from = '';
    store.homeFilter.to = '';
    triggerRender();
  });

  qsa<HTMLButtonElement>('[data-quick-add]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.quickAdd as TransactionType;
      store.addType = type;
      store.addDraft = { key: generateUuid(), busy: false, rcp: '' };
      store.view = 'add';
      triggerRender();
    });
  });

  qs('#quick-cash-btn', root)?.addEventListener('click', () => {
    commitMutation(() => {
      const acct = {
        id: `A${store.state.aid++}`,
        name: 'Cash',
        type: 'Cash',
        open: 0,
        status: 'active' as const,
        created: today(),
      };
      store.state.accounts.push(acct);
      if (store.user) {
        appendAudit(store.state, store.user.id, 'account', acct.id, null, {
          name: 'Cash',
          open: 0,
        });
      }
    });
    triggerRender();
  });

  bindReversalButtons(root);
}
