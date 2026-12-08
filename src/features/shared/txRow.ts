import { escapeHtml, formatINR } from '@/core/utils/format';
import {
  getAccountName,
  getOwnerName,
  reverseTransaction,
  TX_TYPES,
} from '@/domain/ledger';
import type { Transaction } from '@/domain/types';
import { isValidReceiptDataUrl } from '@/domain/validation';
import { commitMutation, store, triggerRender } from '@/state/store';
import { askModal } from '@/ui/components/modal';
import { qsa } from '@/ui/helpers/dom';

const OUTFLOW_TYPES = new Set([
  'expense',
  'withdraw',
  'loanrepay',
  'interest',
  'supplier',
  'reimb',
]);

const INFLOW_TYPES = new Set(['income', 'refund', 'invest', 'loanin']);

export function renderTransactionRow(tx: Transaction): string {
  const isInflow = INFLOW_TYPES.has(tx.type);
  const isOutflow = OUTFLOW_TYPES.has(tx.type);
  const flowClass = isInflow ? 'in' : isOutflow ? 'ex' : '';
  const icon = flowClass === 'in' ? '↓' : flowClass === 'ex' ? '↑' : '⇄';

  const statusTag =
    tx.status === 'reversed' ? '<span class="tag r">reversed</span>' : '';
  const receiptTag = isValidReceiptDataUrl(tx.rcp)
    ? ` <a class="tag" href="${escapeHtml(tx.rcp)}" download="receipt-${tx.id}" rel="noopener">receipt</a>`
    : '';

  const splitMeta = tx.split
    ? ` · Cash ${formatINR(tx.split.c)} + UPI ${formatINR(tx.split.u)}`
    : '';
  const sourceMeta = tx.src
    ? escapeHtml(getAccountName(store.state, tx.src))
    : tx.pers
      ? `Personal (${escapeHtml(getOwnerName(store.state, tx.pers))})`
      : '';
  const destMeta = tx.dst ? ` → ${escapeHtml(getAccountName(store.state, tx.dst))}` : '';
  const reverseBtn =
    tx.status === 'posted' && tx.type !== 'reversal'
      ? `<br><button type="button" class="b g sm" data-rev="${escapeHtml(tx.id)}">Reverse</button>`
      : '';

  return `
    <div class="row">
      <div class="av ${flowClass}">${icon}</div>
      <div class="d">
        <b>${escapeHtml(tx.desc || TX_TYPES[tx.type].l)}</b> ${statusTag}${receiptTag}<br>
        <span class="k">${tx.date} · ${TX_TYPES[tx.type].l}${tx.cat ? ` · ${escapeHtml(tx.cat)}` : ''}${splitMeta} · ${sourceMeta}${destMeta} · ${tx.id}</span><br>
        <span class="tag by">Added by ${escapeHtml(getOwnerName(store.state, tx.by))}</span>
      </div>
      <div class="a num ${flowClass}">${formatINR(tx.amt)}${reverseBtn}</div>
    </div>
  `;
}

export function bindReversalButtons(root: HTMLElement): void {
  qsa<HTMLButtonElement>('[data-rev]', root).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.rev;
      if (!id || !store.user) return;
      const result = await askModal(
        `Reverse ${id}`,
        [{ label: 'Reason for reversal', type: 'text', placeholder: 'e.g. Wrong bill amount' }],
        {
          ok: 'Reverse entry',
          note: 'The original entry stays in the audit trail, marked as reversed.',
        }
      );
      if (!Array.isArray(result) || !result[0].trim()) return;
      const reason = result[0].trim();
      commitMutation(() => {
        if (store.user) reverseTransaction(store.state, store.user.id, id, reason);
      });
      triggerRender();
    });
  });
}
