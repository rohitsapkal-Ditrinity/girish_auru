import { ACCOUNT_TYPES } from '@/config/constants';
import { today } from '@/core/utils/date';
import {
  escapeHtml,
  formatINR,
  generateUuid,
  parseINRToPaise,
} from '@/core/utils/format';
import {
  appendAudit,
  getOperatingAccountBalance,
  getRawAccountBalance,
  postTransaction,
} from '@/domain/ledger';
import { commitMutation, notify, store, triggerRender } from '@/state/store';
import { askModal } from '@/ui/components/modal';
import { qs, qsa } from '@/ui/helpers/dom';

export function renderAccountsView(): string {
  const { state } = store;

  return `
    <h2>Accounts</h2>
    ${state.accounts
      .map(
        (a) => `
      <div class="card">
        <div class="row" style="border:0">
          <div>
            <b>${escapeHtml(a.name)}</b><br>
            <span class="k">${escapeHtml(a.type)} · opened ${formatINR(a.open)}</span>
          </div>
          <div class="a num">
            ${formatINR(getOperatingAccountBalance(a, state.tx))}<br>
            <button type="button" class="b g sm" data-recon="${escapeHtml(a.id)}">Reconcile</button>
          </div>
        </div>
      </div>`
      )
      .join('')}
    <div class="card">
      <h2>New account</h2>
      <label>Name</label>
      <input id="an">
      <label>Type</label>
      <select id="at">
        ${ACCOUNT_TYPES.map((t) => `<option>${escapeHtml(t)}</option>`).join('')}
      </select>
      <label>Opening balance (₹)</label>
      <input id="ao" inputmode="decimal" value="0">
      <button type="button" class="b" id="create-acc-btn">Create account</button>
      <p class="k">Balances come only from the opening balance plus posted entries; they can't be edited. Owner investment and withdrawals are excluded from these balances.</p>
    </div>
  `;
}

export function bindAccountsView(root: HTMLElement): void {
  qsa<HTMLButtonElement>('[data-recon]', root).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const accountId = btn.dataset.recon;
      const acct = store.state.accounts.find((x) => x.id === accountId);
      if (!acct || !store.user) return;

      const sysBalance = getRawAccountBalance(acct, store.state.tx);
      const countRes = await askModal(
        `Reconcile ${acct.name}`,
        [{ label: 'Actual balance (₹)', type: 'text', placeholder: '0.00' }],
        {
          ok: 'Next',
          note: `System shows ${formatINR(sysBalance)}`,
        }
      );
      if (!Array.isArray(countRes)) return;

      const rawActual = countRes[0].trim();
      if (!rawActual) return;
      const actualPaise = rawActual === '0' ? 0 : parseINRToPaise(rawActual);
      const diff = actualPaise - sysBalance;
      let reason = '';
      if (diff) {
        const reasonRes = await askModal(
          'Reconciliation difference',
          [
            {
              label: 'Reason for adjustment (optional)',
              type: 'text',
              placeholder: 'Leave blank to record without adjusting',
            },
          ],
          {
            ok: 'Record reconciliation',
            note: `Difference of ${formatINR(diff)} found.`,
          }
        );
        if (!Array.isArray(reasonRes)) return;
        reason = reasonRes[0].trim();
      }

      commitMutation(() => {
        if (!store.user) return;
        store.state.recon.push({
          ts: new Date().toISOString(),
          acc: acct.id,
          sys: sysBalance,
          act: actualPaise,
          diff,
          by: store.user.id,
          notes: reason,
        });
        appendAudit(
          store.state,
          store.user.id,
          'reconcile',
          acct.id,
          { sys: sysBalance },
          { act: actualPaise, diff },
          reason
        );
        if (diff && reason) {
          const tx = postTransaction(store.state, store.user.id, {
            key: generateUuid(),
            type: 'adjust',
            amount: (Math.abs(diff) / 100).toFixed(2),
            date: today(),
            dst: acct.id,
            notes: reason,
            desc: 'Reconciliation adjustment',
          });
          tx.led = [[acct.id, diff]];
        }
      });

      triggerRender();
    });
  });

  qs('#create-acc-btn', root)?.addEventListener('click', () => {
    const name = (qs<HTMLInputElement>('#an', root)?.value ?? '').trim();
    if (!name) {
      notify('Account name is required.', true);
      return;
    }
    const openVal = qs<HTMLInputElement>('#ao', root)?.value ?? '0';
    const openPaise = openVal === '0' ? 0 : parseINRToPaise(openVal);
    const type = qs<HTMLSelectElement>('#at', root)?.value ?? 'Cash';

    commitMutation(() => {
      const acct = {
        id: `A${store.state.aid++}`,
        name,
        type,
        open: openPaise,
        status: 'active' as const,
        created: today(),
      };
      store.state.accounts.push(acct);
      if (store.user) {
        appendAudit(store.state, store.user.id, 'account', acct.id, null, {
          name,
          open: openPaise,
        });
      }
    });

    triggerRender();
  });
}
