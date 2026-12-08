import { escapeHtml } from '@/core/utils/format';
import { TX_TYPES } from '@/domain/ledger';
import { bindReversalButtons, renderTransactionRow } from '@/features/shared/txRow';
import { store, triggerRender } from '@/state/store';
import { qs } from '@/ui/helpers/dom';
import { bindPagination, getPageSlice, renderPagination } from '@/ui/components/pagination';

export function renderActivityView(): string {
  const { activityFilter: f, state } = store;
  const query = f.q.toLowerCase();

  const matches = state.tx
    .slice()
    .reverse()
    .filter(
      (t) =>
        (!f.type || t.type === f.type) &&
        (!f.acct || t.src === f.acct || t.dst === f.acct) &&
        (!f.owner || t.by === f.owner) &&
        (!query ||
          (t.desc + t.vendor + t.cat + t.ref + t.id).toLowerCase().includes(query))
    );

  const slice = getPageSlice(matches.length, f.page, f.size);
  f.page = slice.page;

  return `
    <h2>Activity</h2>
    <div class="card">
      <input id="act-q" placeholder="Search description, vendor, category" value="${escapeHtml(f.q)}">
      <select id="act-type">
        <option value="">All types</option>
        ${Object.entries(TX_TYPES)
          .map(
            ([k, v]) =>
              `<option value="${k}" ${f.type === k ? 'selected' : ''}>${v.l}</option>`
          )
          .join('')}
      </select>
      <select id="act-acct">
        <option value="">All accounts</option>
        ${state.accounts
          .map(
            (a) =>
              `<option value="${a.id}" ${f.acct === a.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`
          )
          .join('')}
      </select>
      <select id="act-owner">
        <option value="">All owners</option>
        ${state.owners
          .map(
            (o) =>
              `<option value="${o.id}" ${f.owner === o.id ? 'selected' : ''}>${escapeHtml(o.name)}</option>`
          )
          .join('')}
      </select>
    </div>
    <div class="card">
      ${matches.slice(slice.start, slice.end).map(renderTransactionRow).join('') || '<p class="k">No matching transactions.</p>'}
    </div>
    ${renderPagination('act', slice, f.size)}
  `;
}

export function bindActivityView(root: HTMLElement): void {
  qs<HTMLInputElement>('#act-q', root)?.addEventListener('change', (e) => {
    store.activityFilter.q = (e.target as HTMLInputElement).value;
    store.activityFilter.page = 1;
    triggerRender();
  });

  qs<HTMLSelectElement>('#act-type', root)?.addEventListener('change', (e) => {
    store.activityFilter.type = (e.target as HTMLSelectElement).value;
    store.activityFilter.page = 1;
    triggerRender();
  });

  qs<HTMLSelectElement>('#act-acct', root)?.addEventListener('change', (e) => {
    store.activityFilter.acct = (e.target as HTMLSelectElement).value;
    store.activityFilter.page = 1;
    triggerRender();
  });

  qs<HTMLSelectElement>('#act-owner', root)?.addEventListener('change', (e) => {
    store.activityFilter.owner = (e.target as HTMLSelectElement).value;
    store.activityFilter.page = 1;
    triggerRender();
  });

  bindPagination(root, 'act', (c) => {
    Object.assign(store.activityFilter, c);
    triggerRender();
  });

  bindReversalButtons(root);
}
