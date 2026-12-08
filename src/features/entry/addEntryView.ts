import {
  DEFAULT_TOP_EXPENSE_CATS,
  INCOME_CATEGORIES,
  LIMITS,
  METHOD_ACCOUNT_REGEX,
  PAYMENT_METHODS,
} from '@/config/constants';
import { localDateDaysAgo, today } from '@/core/utils/date';
import {
  escapeHtml,
  formatINR,
  generateUuid,
  parseINRToPaise,
} from '@/core/utils/format';
import {
  appendAudit,
  findPossibleDuplicate,
  getAllExpenseCategories,
  postTransaction,
  TX_TYPES,
} from '@/domain/ledger';
import type { TransactionDraft, TransactionType } from '@/domain/types';
import { detectReceiptMime } from '@/domain/validation';
import {
  commitMutation,
  notify,
  persistState,
  store,
  triggerRender,
} from '@/state/store';
import { askModal } from '@/ui/components/modal';
import { qs, qsa } from '@/ui/helpers/dom';

const ENTRY_TYPES: readonly TransactionType[] = [
  'expense',
  'income',
  'supplier',
  'transfer',
  'invest',
  'withdraw',
  'loanin',
  'loanrepay',
  'interest',
  'refund',
  'reimb',
  'adjust',
];

function renderChips(
  id: string,
  items: ReadonlyArray<[value: string, label: string]>,
  selected: string,
  extraHtml = ''
): string {
  return `
    <div class="chips w" id="c_${id}">
      ${items
        .map(
          ([v, label]) =>
            `<button type="button" class="chip ${v === selected ? 'on' : ''}" data-pick="${id}" data-v="${escapeHtml(v)}">${escapeHtml(label)}</button>`
        )
        .join('')}
      ${extraHtml}
    </div>
    <input type="hidden" id="f_${id}" value="${escapeHtml(selected)}">
  `;
}

function getOrCreateMethodAccount(method: string): string {
  const regex = METHOD_ACCOUNT_REGEX[method];
  const existing = store.state.accounts.find(
    (a) => a.status !== 'closed' && regex && regex.test(`${a.name} ${a.type}`)
  );
  if (existing) return existing.id;

  const newAccount = {
    id: `A${store.state.aid}`,
    name: method + (method === 'UPI' ? ' account' : ''),
    type: method === 'UPI' ? 'UPI account' : method,
    open: 0,
    status: 'active' as const,
    created: today(),
  };

  if (
    commitMutation(() => {
      store.state.accounts.push(newAccount);
      store.state.aid += 1;
      if (store.user) {
        appendAudit(store.state, store.user.id, 'account', newAccount.id, null, {
          name: newAccount.name,
          open: 0,
        });
      }
    })
  ) {
    notify(`Added ${newAccount.name} account`);
    return newAccount.id;
  }

  return store.state.accounts.find((y) => y.status !== 'closed')?.id ?? '';
}

export function renderAddEntryView(): string {
  const { addType, state, user } = store;
  const def = TX_TYPES[addType];
  const lastDefaults = (state.last ?? {})[addType] ?? {};
  const activeAccounts = state.accounts.filter((a) => a.status !== 'closed');

  if (!activeAccounts.length) {
    return `
      <h2>Add entry</h2>
      <div class="card">
        <p>Create an account first (for example Cash or Bank) so money has somewhere to move from or into.</p>
        <button type="button" class="b" style="width:100%;margin-top:12px" id="add-quick-cash">Create a Cash account</button>
        <button type="button" class="b g" style="width:100%;margin-top:8px" id="add-goto-accounts">Add a different account</button>
      </div>
    `;
  }

  const accountOptions: Array<[string, string]> = activeAccounts.map((a) => [a.id, a.name]);
  const hasAccount = (id?: string) => activeAccounts.some((a) => a.id === id);

  const srcDefault =
    (def.pers && lastDefaults.src === 'personal') || hasAccount(lastDefaults.src)
      ? (lastDefaults.src ?? activeAccounts[0].id)
      : activeAccounts[0].id;
  const dstDefault = hasAccount(lastDefaults.dst)
    ? (lastDefaults.dst ?? activeAccounts[0].id)
    : (activeAccounts.find((a) => a.id !== srcDefault) ?? activeAccounts[0]).id;

  const payFrom = Boolean(def.s && !def.d);
  const payInto = Boolean(def.d && !def.s);
  const canPay = ['income', 'expense', 'supplier', 'refund'].includes(addType);
  const methodDefault = payFrom || payInto ? (lastDefaults.method ?? 'Cash') : '';

  const findAccountForMethod = (method: string): string => {
    const regex = METHOD_ACCOUNT_REGEX[method];
    const found = activeAccounts.find((a) => regex && regex.test(`${a.name} ${a.type}`));
    return found ? found.id : activeAccounts[0].id;
  };

  const payMethods = canPay
    ? PAYMENT_METHODS
    : PAYMENT_METHODS.filter((m) => m !== 'Cash+UPI');

  const paySel =
    def.pers && lastDefaults.src === 'personal'
      ? 'personal'
      : payFrom
        ? payMethods.includes(methodDefault)
          ? methodDefault
          : 'Cash'
        : 'Cash';
  const intoSel = payInto
    ? payMethods.includes(methodDefault)
      ? methodDefault
      : 'Cash'
    : 'Cash';
  const isSplit = payFrom ? paySel === 'Cash+UPI' : methodDefault === 'Cash+UPI';

  const splitAccDefault = hasAccount(lastDefaults.splitacc)
    ? (lastDefaults.splitacc ?? activeAccounts[0].id)
    : findAccountForMethod('UPI') !== findAccountForMethod('Cash')
      ? findAccountForMethod('UPI')
      : (activeAccounts.find((a) => a.id !== findAccountForMethod('Cash')) ?? activeAccounts[0]).id;

  const paySrc =
    paySel === 'personal'
      ? 'personal'
      : paySel === 'Cash+UPI'
        ? findAccountForMethod('Cash')
        : findAccountForMethod(paySel);
  const intoDst =
    intoSel === 'Cash+UPI' ? findAccountForMethod('Cash') : findAccountForMethod(intoSel);

  const splitBox = `
    <div id="splitbox" style="display:${isSplit ? '' : 'none'}">
      <div class="grid">
        <div>
          <label>Cash amount (₹)</label>
          <input class="amt2" id="f_cashAmt" inputmode="decimal" placeholder="0">
        </div>
        <div>
          <label>UPI / online amount (₹)</label>
          <input class="amt2" id="f_upiAmt" inputmode="decimal" placeholder="0">
        </div>
      </div>
      <label>Second account (UPI / online)</label>
      ${renderChips('splitacc', accountOptions, splitAccDefault)}
    </div>
  `;

  let catHtml = '';
  if (def.c) {
    const baseCats =
      def.c === 'i' ? [...INCOME_CATEGORIES] : getAllExpenseCategories(state);
    const usageCount: Record<string, number> = {};
    state.tx.forEach((t) => {
      if (t.type === addType && t.cat) {
        usageCount[t.cat] = (usageCount[t.cat] ?? 0) + 1;
      }
    });
    const topCats = [
      ...new Set([
        ...Object.keys(usageCount).sort((a, b) => usageCount[b] - usageCount[a]),
        ...(def.c === 'i' ? INCOME_CATEGORIES : DEFAULT_TOP_EXPENSE_CATS),
      ]),
    ]
      .filter((c) => baseCats.includes(c))
      .slice(0, 8);

    catHtml = `
      <label>Category</label>
      ${renderChips(
        'cat',
        topCats.map((c) => [c, c]),
        '',
        '<button type="button" class="chip" id="cat-more-btn">More…</button>'
      )}
      <select id="catall" style="display:none">
        <option value="">All categories…</option>
        ${baseCats.map((c) => `<option>${escapeHtml(c)}</option>`).join('')}
        ${def.c === 'e' ? '<option value="__n">+ New category…</option>' : ''}
      </select>
    `;
  }

  const vendors = [...new Set(state.tx.map((t) => t.vendor).filter(Boolean))].slice(-50);

  const srcSection = payFrom
    ? `
      <label>Paid from</label>
      <div class="chips w" id="c_src">
        ${[
          ...payMethods.map((m) => [m, m] as [string, string]),
          ...(def.pers ? ([['personal', 'Paid personally']] as [string, string][]) : []),
        ]
          .map(
            ([v, label]) =>
              `<button type="button" class="chip ${v === paySel ? 'on' : ''}" data-pick-pay="${escapeHtml(v)}">${escapeHtml(label)}</button>`
          )
          .join('')}
      </div>
      <input type="hidden" id="f_src" value="${escapeHtml(paySrc)}">
      <input type="hidden" id="f_method" value="${escapeHtml(paySel === 'personal' ? '' : paySel)}">
      ${canPay ? splitBox : ''}
    `
    : def.s
      ? `<label>${def.d ? 'From account' : 'Paid from'}</label>${renderChips(
          'src',
          def.pers ? [...accountOptions, ['personal', 'Paid personally']] : accountOptions,
          srcDefault
        )}`
      : '<input type="hidden" id="f_src">';

  const dstSection = payInto
    ? `
      <label>Into account</label>
      <div class="chips w" id="c_dst">
        ${payMethods
          .map(
            (m) =>
              `<button type="button" class="chip ${m === intoSel ? 'on' : ''}" data-pick-into="${escapeHtml(m)}">${escapeHtml(m)}</button>`
          )
          .join('')}
      </div>
      <input type="hidden" id="f_dst" value="${escapeHtml(intoDst)}">
      <input type="hidden" id="f_method" value="${escapeHtml(intoSel)}">
      ${canPay ? splitBox : ''}
    `
    : def.d
      ? `<label>To account</label>${renderChips('dst', accountOptions, dstDefault)}`
      : '<input type="hidden" id="f_dst">';

  return `
    <h2>Add entry</h2>
    <div class="chips">
      ${ENTRY_TYPES.map(
        (k) =>
          `<button type="button" class="chip ${k === addType ? 'on' : ''}" data-entry-type="${k}">${TX_TYPES[k].l}</button>`
      ).join('')}
    </div>
    <div class="card" id="amtbox" style="display:${isSplit ? 'none' : ''}">
      <div class="k" style="text-align:center">Amount</div>
      <div class="amtbox">
        <span>₹</span>
        <input class="amt" id="f_amount" inputmode="decimal" enterkeyhint="done" placeholder="0" autocomplete="off">
      </div>
    </div>
    <div class="card">
      ${!payFrom && !payInto ? '<input type="hidden" id="f_method" value="">' : ''}
      ${catHtml}
      ${srcSection}
      ${dstSection}
      <div id="ownrow" style="display:${def.o ? '' : 'none'}">
        <label>${def.o ? 'Owner' : 'Paid by owner'}</label>
        ${renderChips(
          'own',
          state.owners.map((o) => [o.id, o.name]),
          user?.id ?? ''
        )}
      </div>
      <label>Date</label>
      <div class="chips w" id="c_date">
        <button type="button" class="chip on" data-day="0">Today</button>
        <button type="button" class="chip" data-day="1">Yesterday</button>
        <button type="button" class="chip" data-day="2">Other date</button>
      </div>
      <input type="date" id="f_date" value="${today()}" style="display:none">
      <label class="chip" style="display:inline-flex;align-items:center;margin-bottom:8px">
        Add receipt photo or PDF
        <input type="file" id="f_rcp_file" accept="image/*,application/pdf" hidden>
      </label>
      <details class="more" ${addType === 'adjust' ? 'open' : ''}>
        <summary>More details (vendor, note, reference)</summary>
        ${
          canPay
            ? `<label>Vendor / customer</label><input id="f_vendor" list="vl"><datalist id="vl">${vendors.map((v) => `<option value="${escapeHtml(v)}">`).join('')}</datalist>`
            : ''
        }
        <label>Description</label>
        <input id="f_desc" placeholder="Leave blank to use the category">
        <label>Reference no.</label>
        <input id="f_ref">
        <label>Notes${addType === 'adjust' ? ' (reason required)' : ''}</label>
        <textarea id="f_notes" rows="2"></textarea>
      </details>
    </div>
    <div class="sticky" style="display:flex;gap:8px">
      <button type="button" class="b g sb" style="flex:1" id="save-another-btn">Save &amp; add another</button>
      <button type="button" class="b sb" id="sv" style="flex:1.3">Save ${escapeHtml(def.l.toLowerCase())}</button>
    </div>
  `;
}

function submitEntry(addAnother: boolean, root: HTMLElement): void {
  if (store.addDraft.busy || !store.user) return;

  const val = (id: string) =>
    qs<HTMLInputElement | HTMLTextAreaElement>(`#f_${id}`, root)?.value ?? '';

  const draft: TransactionDraft = {
    key: store.addDraft.key,
    type: store.addType,
    rcp: store.addDraft.rcp,
    amount: val('amount'),
    date: val('date'),
    src: val('src'),
    dst: val('dst'),
    own: val('own'),
    cat: val('cat'),
    vendor: val('vendor'),
    method: val('method'),
    cashAmt: val('cashAmt'),
    upiAmt: val('upiAmt'),
    splitacc: val('splitacc'),
    desc: val('desc') || val('cat'),
    ref: val('ref'),
    notes: val('notes'),
  };

  const isSplit = draft.method === 'Cash+UPI';
  const totalPaise = isSplit
    ? parseINRToPaise(draft.cashAmt || '0') + parseINRToPaise(draft.upiAmt || '0')
    : parseINRToPaise(draft.amount || '');

  if (!totalPaise) {
    notify(
      isSplit ? 'Enter cash and/or UPI amount.' : 'Enter the amount first.',
      true
    );
    qs<HTMLInputElement>(isSplit ? '#f_cashAmt' : '#f_amount', root)?.focus();
    return;
  }

  if (TX_TYPES[store.addType].c && !draft.cat) {
    notify('Tap a category.', true);
    return;
  }

  const dup = findPossibleDuplicate(
    store.state,
    isSplit ? { ...draft, amount: (totalPaise / 100).toFixed(2) } : draft
  );
  if (
    dup &&
    !window.confirm(`Possible duplicate of ${dup.id} (${dup.desc}). Save anyway?`)
  ) {
    return;
  }

  const saveButtons = qsa<HTMLButtonElement>('.sb', root);
  store.addDraft.busy = true;
  saveButtons.forEach((b) => (b.disabled = true));

  const saved = commitMutation(() => {
    if (!store.user) return;
    postTransaction(store.state, store.user.id, draft);
    store.state.last = store.state.last ?? {};
    store.state.last[store.addType] = {
      src: draft.src,
      dst: draft.dst,
      cat: draft.cat,
      method: draft.method,
      splitacc: draft.splitacc,
    };
  });

  if (saved) {
    notify(`Saved ${formatINR(totalPaise)}${draft.cat ? ` · ${draft.cat}` : ''}`);
    store.addDraft = { key: generateUuid(), busy: false, rcp: '' };
    if (!addAnother) store.view = 'home';
    triggerRender();
  } else {
    store.addDraft.busy = false;
    saveButtons.forEach((b) => (b.disabled = false));
  }
}

export function bindAddEntryView(root: HTMLElement): void {
  qs('#add-quick-cash', root)?.addEventListener('click', () => {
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

  qs('#add-goto-accounts', root)?.addEventListener('click', () => {
    store.view = 'accounts';
    triggerRender();
  });

  qsa<HTMLButtonElement>('[data-entry-type]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      store.addType = btn.dataset.entryType as TransactionType;
      store.addDraft = { key: generateUuid(), busy: false, rcp: '' };
      triggerRender();
    });
  });

  const sanitizeDecimalInput = (el: HTMLInputElement | null) => {
    el?.addEventListener('input', () => {
      el.value = el.value.replace(/[^0-9.]/g, '');
    });
  };
  const amtInput = qs<HTMLInputElement>('#f_amount', root);
  sanitizeDecimalInput(amtInput);
  sanitizeDecimalInput(qs<HTMLInputElement>('#f_cashAmt', root));
  sanitizeDecimalInput(qs<HTMLInputElement>('#f_upiAmt', root));

  amtInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitEntry(false, root);
  });

  const applyPick = async (fieldId: string, value: string, chipEl?: HTMLElement) => {
    let resolved = value;
    if (resolved === '__n') {
      const res = await askModal(
        'New category',
        [{ label: 'Category name', type: 'text', placeholder: 'e.g. Packaging' }],
        { ok: 'Add category' }
      );
      const created = Array.isArray(res) ? res[0].trim().slice(0, 40) : '';
      if (!created) return;
      resolved = created;
      if (!store.state.cats.includes(resolved)) {
        store.state.cats.push(resolved);
        persistState();
      }
    }
    const hidden = qs<HTMLInputElement>(`#f_${fieldId}`, root);
    if (hidden) hidden.value = resolved;
    qsa(`#c_${fieldId} .chip`, root).forEach((c) => c.classList.toggle('on', c === chipEl));

    if (fieldId === 'src') {
      const ownerRow = qs<HTMLElement>('#ownrow', root);
      if (ownerRow && !TX_TYPES[store.addType].o) {
        ownerRow.style.display = resolved === 'personal' ? '' : 'none';
      }
    }
  };

  qsa<HTMLButtonElement>('[data-pick]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      const fieldId = btn.dataset.pick;
      if (fieldId) void applyPick(fieldId, btn.dataset.v ?? '', btn);
    });
  });

  qs('#cat-more-btn', root)?.addEventListener('click', () => {
    const sel = qs<HTMLSelectElement>('#catall', root);
    if (sel) sel.style.display = 'block';
  });

  qs<HTMLSelectElement>('#catall', root)?.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement;
    void applyPick('cat', sel.value);
  });

  qsa<HTMLButtonElement>('[data-pick-pay]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.pickPay ?? '';
      qsa('#c_src .chip', root).forEach((c) => c.classList.toggle('on', c === btn));
      const ownerRow = qs<HTMLElement>('#ownrow', root);
      if (ownerRow && !TX_TYPES[store.addType].o) {
        ownerRow.style.display = val === 'personal' ? '' : 'none';
      }

      const srcInput = qs<HTMLInputElement>('#f_src', root);
      const methodInput = qs<HTMLInputElement>('#f_method', root);
      const splitBox = qs<HTMLElement>('#splitbox', root);
      const amtBox = qs<HTMLElement>('#amtbox', root);

      if (val === 'personal') {
        if (srcInput) srcInput.value = 'personal';
        if (methodInput) methodInput.value = '';
        if (splitBox) splitBox.style.display = 'none';
        if (amtBox) amtBox.style.display = '';
        return;
      }

      let srcId = '';
      let secondId = '';
      if (val === 'Cash+UPI') {
        srcId = getOrCreateMethodAccount('Cash');
        secondId = getOrCreateMethodAccount('UPI');
      } else {
        srcId = getOrCreateMethodAccount(val);
      }

      if (srcInput) srcInput.value = srcId;
      if (methodInput) methodInput.value = val;
      const splitAccInput = qs<HTMLInputElement>('#f_splitacc', root);
      if (splitAccInput && secondId) splitAccInput.value = secondId;
      if (splitBox) splitBox.style.display = val === 'Cash+UPI' ? '' : 'none';
      if (amtBox) amtBox.style.display = val === 'Cash+UPI' ? 'none' : '';
    });
  });

  qsa<HTMLButtonElement>('[data-pick-into]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.pickInto ?? '';
      qsa('#c_dst .chip', root).forEach((c) => c.classList.toggle('on', c === btn));

      let dstId = '';
      let secondId = '';
      if (val === 'Cash+UPI') {
        dstId = getOrCreateMethodAccount('Cash');
        secondId = getOrCreateMethodAccount('UPI');
      } else {
        dstId = getOrCreateMethodAccount(val);
      }

      const dstInput = qs<HTMLInputElement>('#f_dst', root);
      const methodInput = qs<HTMLInputElement>('#f_method', root);
      const splitAccInput = qs<HTMLInputElement>('#f_splitacc', root);
      const splitBox = qs<HTMLElement>('#splitbox', root);
      const amtBox = qs<HTMLElement>('#amtbox', root);

      if (dstInput) dstInput.value = dstId;
      if (methodInput) methodInput.value = val;
      if (splitAccInput && secondId) splitAccInput.value = secondId;
      if (splitBox) splitBox.style.display = val === 'Cash+UPI' ? '' : 'none';
      if (amtBox) amtBox.style.display = val === 'Cash+UPI' ? 'none' : '';
    });
  });

  qsa<HTMLButtonElement>('#c_date [data-day]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      const offset = Number(btn.dataset.day ?? 0);
      const dateInput = qs<HTMLInputElement>('#f_date', root);
      if (dateInput) {
        if (offset === 2) {
          dateInput.style.display = 'block';
        } else {
          dateInput.style.display = 'none';
          dateInput.value = localDateDaysAgo(offset);
        }
      }
      qsa('#c_date .chip', root).forEach((c) => c.classList.toggle('on', c === btn));
    });
  });

  qs<HTMLInputElement>('#f_rcp_file', root)?.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > LIMITS.MAX_RECEIPT_BYTES) {
      input.value = '';
      notify('Receipt must be under 400 KB.', true);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const buf = reader.result as ArrayBuffer;
      const mime = detectReceiptMime(buf);
      if (!mime) {
        input.value = '';
        notify('Only JPEG, PNG or PDF files are accepted.', true);
        return;
      }
      const urlReader = new FileReader();
      urlReader.onload = () => {
        store.addDraft.rcp = String(urlReader.result ?? '');
        notify('Receipt attached.');
      };
      urlReader.readAsDataURL(new Blob([buf], { type: mime }));
    };
    reader.readAsArrayBuffer(file);
  });

  qs('#save-another-btn', root)?.addEventListener('click', () => submitEntry(true, root));
  qs('#sv', root)?.addEventListener('click', () => submitEntry(false, root));

  window.setTimeout(() => amtInput?.focus(), 80);
}
