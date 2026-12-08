import { qs, qsa } from '@/ui/helpers/dom';

export const PAGE_SIZES = [10, 25, 50, 100] as const;

export interface PageSlice {
  page: number;
  pages: number;
  start: number;
  end: number;
  total: number;
}

/** Clamps the requested page into range and returns the slice boundaries. */
export function getPageSlice(total: number, page: number, size: number): PageSlice {
  const pages = Math.max(1, Math.ceil(total / size));
  const safe = Math.min(Math.max(1, page), pages);
  const start = (safe - 1) * size;
  return { page: safe, pages, start, end: Math.min(start + size, total), total };
}

function pageWindow(page: number, pages: number): Array<number | '…'> {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: Array<number | '…'> = [1];
  const from = Math.max(2, page - 1);
  const to = Math.min(pages - 1, page + 1);
  if (from > 2) out.push('…');
  for (let i = from; i <= to; i++) out.push(i);
  if (to < pages - 1) out.push('…');
  out.push(pages);
  return out;
}

/** Page controls: summary, page-size picker, previous / numbered / next. */
export function renderPagination(id: string, slice: PageSlice, size: number): string {
  if (slice.total === 0) return '';
  const { page, pages, start, end, total } = slice;
  const numbers = pageWindow(page, pages)
    .map((p) =>
      p === '…'
        ? '<span class="pg-gap" aria-hidden="true">…</span>'
        : `<button type="button" class="pg-btn${p === page ? ' on' : ''}" data-page="${p}" ${p === page ? 'aria-current="page"' : ''} aria-label="Page ${p}">${p}</button>`
    )
    .join('');

  return `
    <div class="pager noprint" data-pager="${id}">
      <div class="pg-info">Showing <b>${start + 1}–${end}</b> of <b>${total}</b></div>
      <div class="pg-nav">
        <button type="button" class="pg-btn pg-arrow" data-page="${page - 1}" aria-label="Previous page" ${page <= 1 ? 'disabled' : ''}>‹</button>
        ${numbers}
        <button type="button" class="pg-btn pg-arrow" data-page="${page + 1}" aria-label="Next page" ${page >= pages ? 'disabled' : ''}>›</button>
      </div>
      <label class="pg-size">Per page
        <select class="pager-size" aria-label="Rows per page">
          ${PAGE_SIZES.map((n) => `<option value="${n}" ${n === size ? 'selected' : ''}>${n}</option>`).join('')}
        </select>
      </label>
    </div>
  `;
}

export function bindPagination(
  root: HTMLElement,
  id: string,
  onChange: (change: { page?: number; size?: number }) => void
): void {
  const pager = qs<HTMLElement>(`[data-pager="${id}"]`, root);
  if (!pager) return;
  qsa<HTMLButtonElement>('button[data-page]', pager).forEach((btn) => {
    btn.addEventListener('click', () => {
      const page = Number(btn.dataset.page);
      if (!Number.isFinite(page) || btn.disabled) return;
      onChange({ page });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
  qs<HTMLSelectElement>('.pager-size', pager)?.addEventListener('change', (e) => {
    onChange({ size: Number((e.target as HTMLSelectElement).value), page: 1 });
  });
}
