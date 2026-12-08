import { localDateFromTimestamp } from '@/core/utils/date';
import { escapeHtml, formatINR } from '@/core/utils/format';
import { verifyLedgerIntegrity } from '@/domain/integrity';
import { formatAuditRecord } from '@/domain/journal';
import { getOwnerName } from '@/domain/ledger';
import type { JournalLine } from '@/domain/types';
import { exportAuditCsv } from '@/services/exportService';
import { notify, store, triggerRender } from '@/state/store';
import { qs, qsa } from '@/ui/helpers/dom';
import { bindPagination, getPageSlice, renderPagination } from '@/ui/components/pagination';

function renderJournalTable(lines: JournalLine[]): string {
  if (!lines.length) return '';
  return `
    <div style="overflow-x:auto">
      <table class="jt">
        <tr><th>Journal entry</th><th>Debit</th><th>Credit</th></tr>
        ${lines
          .map(
            ([side, name, amt]) =>
              `<tr><td>${escapeHtml(name)}</td><td class="num">${side === 'Dr' ? formatINR(amt) : ''}</td><td class="num">${side === 'Cr' ? formatINR(amt) : ''}</td></tr>`
          )
          .join('')}
      </table>
    </div>
  `;
}

function renderFilterSelect(
  id: string,
  selected: string,
  options: ReadonlyArray<[string, string]>
): string {
  return `
    <select id="${id}">
      ${options
        .map(
          ([val, label]) =>
            `<option value="${escapeHtml(val)}" ${selected === val ? 'selected' : ''}>${escapeHtml(label)}</option>`
        )
        .join('')}
    </select>
  `;
}

export async function runIntegrityVerification(): Promise<void> {
  const results = await verifyLedgerIntegrity(store.state);
  store.integrityResults = results;
  triggerRender();
  const allOk = results.every((r) => r[0]);
  notify(allOk ? 'All integrity checks passed.' : 'Integrity problems found.', !allOk);
}

export function renderAuditView(): string {
  const { auditFilter: af, state, integrityResults } = store;
  const allEntries = state.audit.map((a, i) => ({
    a,
    i,
    ...formatAuditRecord(state, a),
  }));
  const query = af.q.toLowerCase();

  const filtered = allEntries
    .filter(
      (x) =>
        (!af.a || x.g === af.a) &&
        (!af.o || x.a.by === af.o) &&
        (!af.from || localDateFromTimestamp(x.a.ts) >= af.from) &&
        (!af.to || localDateFromTimestamp(x.a.ts) <= af.to) &&
        (!query ||
          (x.t + x.d.join(' ') + x.a.id + (x.a.why || '')).toLowerCase().includes(query))
    )
    .reverse();

  const slice = getPageSlice(filtered.length, af.page, af.size);
  af.page = slice.page;
  const countGroup = (group: string) => allEntries.filter((x) => x.g === group).length;
  let lastDay = '';
  let timelineHtml = '';

  filtered.slice(slice.start, slice.end).forEach((x) => {
    const dayKey = localDateFromTimestamp(x.a.ts);
    if (dayKey !== lastDay) {
      lastDay = dayKey;
      const dayLabel = new Date(x.a.ts).toLocaleDateString('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
      timelineHtml += `<div class="dh">${dayLabel}</div>`;
    }

    const timeLabel = new Date(x.a.ts).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });

    timelineHtml += `
      <details class="ae">
        <summary>
          <span class="ai ${x.k}">${x.ic}</span>
          <span class="at">
            <b>${escapeHtml(x.t)}</b>
            <span class="k">${timeLabel} · ${escapeHtml(getOwnerName(state, x.a.by))} · ${escapeHtml(x.a.id)}</span>
          </span>
          ${typeof x.amt === 'number' ? `<span class="aa num">${formatINR(x.amt)}</span>` : ''}
        </summary>
        <div class="ab">
          ${x.d.map((line) => `<div>${escapeHtml(line)}</div>`).join('')}
          ${x.a.why ? `<div class="why"><b>Reason:</b> ${escapeHtml(x.a.why)}</div>` : ''}
          ${renderJournalTable(x.j)}
          <div class="k">Entry #${x.i + 1} · seal ${x.a.h ? x.a.h.slice(0, 12) : 'pending'} · ${escapeHtml(x.a.ts)}</div>
        </div>
      </details>
    `;
  });

  const bannerStatus = integrityResults.length
    ? `<div style="margin-top:6px"><span class="tag ${integrityResults[0][0] ? 'ok' : 'r'}">${integrityResults[0][0] ? 'PASS' : 'FAIL'}</span> ${escapeHtml(integrityResults[0][1])}</div>`
    : '';

  return `
    <h2>Audit trail</h2>
    <p class="k" style="margin:-8px 0 14px">A permanent record of who did what and when. Open any entry to see the accounting journal behind it.</p>
    <div class="card" style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap">
      <div style="flex:1;min-width:200px">
        <b>Tamper-evident record</b>
        <div class="k">Each entry is cryptographically linked to the one before it. Entries cannot be edited or deleted.</div>
        ${bannerStatus}
      </div>
      <button type="button" class="b g sm noprint" id="audit-verify-btn">Verify now</button>
    </div>
    <div class="ast">
      <div class="card"><div class="k">Entries</div><div class="v num">${allEntries.length}</div></div>
      <div class="card"><div class="k">Transactions recorded</div><div class="v num">${countGroup('tx')}</div></div>
      <div class="card"><div class="k">Reversals</div><div class="v num">${countGroup('rev')}</div></div>
      <div class="card"><div class="k">Accounts and reconciliations</div><div class="v num">${countGroup('acct')}</div></div>
    </div>
    <div class="card noprint">
      <div class="fg">
        <div><label>Search</label><input id="af-q" value="${escapeHtml(af.q)}" placeholder="Reference, reason, category"></div>
        <div><label>Show</label>${renderFilterSelect('af-a', af.a, [
          ['', 'All activity'],
          ['tx', 'Transactions recorded'],
          ['rev', 'Reversals'],
          ['acct', 'Accounts, budgets, reconciliations'],
          ['sec', 'Security'],
        ])}</div>
        <div><label>Owner</label>${renderFilterSelect('af-o', af.o, [
          ['', 'Both owners'],
          ...state.owners.map((o) => [o.id, o.name] as [string, string]),
        ])}</div>
        <div><label>From</label><input type="date" id="af-from" value="${escapeHtml(af.from)}"></div>
        <div><label>To</label><input type="date" id="af-to" value="${escapeHtml(af.to)}"></div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="b g sm" id="audit-csv-btn">Export CSV</button>
        <button type="button" class="b g sm" id="audit-print-btn">Print for accountant</button>
      </div>
    </div>
    ${timelineHtml || '<div class="card"><p class="k">No audit entries match these filters.</p></div>'}
    ${renderPagination('audit', slice, af.size)}
    <p class="k">${filtered.length} of ${allEntries.length} entries match, newest first. Times are in your local time zone.</p>
  `;
}

export function bindAuditView(root: HTMLElement): void {
  qs('#audit-verify-btn', root)?.addEventListener('click', () => {
    void runIntegrityVerification();
  });

  qs<HTMLInputElement>('#af-q', root)?.addEventListener('change', (e) => {
    store.auditFilter.q = (e.target as HTMLInputElement).value;
    store.auditFilter.page = 1;
    triggerRender();
  });

  qs<HTMLSelectElement>('#af-a', root)?.addEventListener('change', (e) => {
    store.auditFilter.a = (e.target as HTMLSelectElement).value;
    store.auditFilter.page = 1;
    triggerRender();
  });

  qs<HTMLSelectElement>('#af-o', root)?.addEventListener('change', (e) => {
    store.auditFilter.o = (e.target as HTMLSelectElement).value;
    store.auditFilter.page = 1;
    triggerRender();
  });

  qs<HTMLInputElement>('#af-from', root)?.addEventListener('change', (e) => {
    store.auditFilter.from = (e.target as HTMLInputElement).value;
    store.auditFilter.page = 1;
    triggerRender();
  });

  qs<HTMLInputElement>('#af-to', root)?.addEventListener('change', (e) => {
    store.auditFilter.to = (e.target as HTMLInputElement).value;
    store.auditFilter.page = 1;
    triggerRender();
  });

  qs('#audit-csv-btn', root)?.addEventListener('click', () => exportAuditCsv());

  qs('#audit-print-btn', root)?.addEventListener('click', () => {
    qsa<HTMLDetailsElement>('details.ae', root).forEach((d) => {
      d.open = true;
    });
    window.print();
  });

  bindPagination(root, 'audit', (c) => {
    Object.assign(store.auditFilter, c);
    triggerRender();
  });
}
