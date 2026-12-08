import { isSupabaseConfigured } from '@/config/env';
import { getLastOwnerId } from '@/core/storage/vaultStorage';
import { escapeHtml } from '@/core/utils/format';
import { createBlankState } from '@/domain/ledger';
import { CRYPTO_CONFIG } from '@/config/constants';
import { loginWithOwner, resetPasswordFlow } from '@/services/authService';
import { createLedgerSimple, signInAndOpenLedger } from '@/services/simpleAuth';
import {
  getCloudStatus,
  selectActiveTenant,
  startNewLocalTenant,
} from '@/services/supabase/supabaseSyncService';
import { notify, store, triggerRender } from '@/state/store';
import { GATE_BRAND_HTML, LOCK_ICON } from '@/ui/components/icons';
import { askModal } from '@/ui/components/modal';
import { qs, qsa } from '@/ui/helpers/dom';

let setupMode: 'signin' | 'create' = isSupabaseConfigured() ? 'signin' : 'create';

export function renderSetupGate(): string {
  const cloud = getCloudStatus();
  const cloudOn = isSupabaseConfigured();
  const min = CRYPTO_CONFIG.MIN_PASSWORD_LENGTH;

  const signIn = `
    <h2>Sign in</h2>
    <p class="k" style="margin-bottom:14px">Use the email and password you created. Your ledger loads automatically and stays in sync with your partner.</p>
    <label for="si-email">Email</label>
    <input id="si-email" type="email" autocomplete="email" value="${escapeHtml(cloud.email ?? '')}">
    <label for="si-pw">Password</label>
    <input id="si-pw" type="password" autocomplete="current-password" enterkeyhint="go">
    <button type="button" class="b go" id="si-go" style="margin-top:12px">Sign in</button>
    <p class="k" style="margin-top:14px;text-align:center">Partner? Open the invite link the owner sent you.<br>
      First owner? <a href="#" id="to-create">Create the ledger</a></p>
  `;

  const create = `
    <h2>Create your ledger</h2>
    <p class="k" style="margin-bottom:14px">One login for you. Your partner joins later with an invite link.</p>
    <label for="cr-rest">Restaurant name</label>
    <input id="cr-rest" value="${escapeHtml(cloud.tenantName || 'Restaurant Ledger')}" maxlength="60">
    <label for="cr-name">Your name</label>
    <input id="cr-name" maxlength="40" autocomplete="name">
    ${cloudOn ? '<label for="cr-email">Email</label><input id="cr-email" type="email" autocomplete="email">' : ''}
    <label for="cr-pw">Password (min ${min} characters)</label>
    <input id="cr-pw" type="password" autocomplete="new-password">
    <div class="warn">Your data is encrypted with this password. If everyone forgets it, it cannot be recovered.</div>
    <button type="button" class="b go" id="cr-go">Create ledger</button>
    ${cloudOn ? '<p class="k" style="margin-top:14px;text-align:center"><a href="#" id="to-signin">Back to sign in</a></p>' : ''}
  `;

  return `
    <div class="gate">
      <div class="gw">
        ${GATE_BRAND_HTML}
        <section class="gf"><div>${setupMode === 'signin' && cloudOn ? signIn : create}</div></section>
      </div>
    </div>
  `;
}

export function bindSetupGate(root: HTMLElement): void {
  const val = (id: string) => qs<HTMLInputElement>(id, root)?.value ?? '';

  qs('#to-create', root)?.addEventListener('click', (e) => {
    e.preventDefault();
    setupMode = 'create';
    triggerRender();
  });
  qs('#to-signin', root)?.addEventListener('click', (e) => {
    e.preventDefault();
    setupMode = 'signin';
    triggerRender();
  });

  const run = async (btn: HTMLButtonElement | null, busy: string, label: string, job: () => Promise<string | null>) => {
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = busy;
    const err = await job();
    if (err) {
      notify(err, true);
      btn.disabled = false;
      btn.textContent = label;
    }
  };

  const signInBtn = qs<HTMLButtonElement>('#si-go', root);
  const doSignIn = () =>
    void run(signInBtn, 'Signing in…', 'Sign in', () =>
      signInAndOpenLedger(val('#si-email'), val('#si-pw'))
    );
  signInBtn?.addEventListener('click', doSignIn);
  qs('#si-pw', root)?.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') doSignIn();
  });

  const createBtn = qs<HTMLButtonElement>('#cr-go', root);
  createBtn?.addEventListener('click', () =>
    void run(createBtn, 'Creating…', 'Create ledger', () =>
      createLedgerSimple({
        restaurant: val('#cr-rest'),
        name: val('#cr-name'),
        email: val('#cr-email'),
        password: val('#cr-pw'),
      })
    )
  );
}

export function renderUnlockGate(): string {
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const lastOwner = getLastOwnerId();
  const owners = store.state.owners;
  const selectedId = owners.some((o) => o.id === lastOwner)
    ? (lastOwner ?? owners[0]?.id ?? '')
    : (owners[0]?.id ?? '');

  const cloud = getCloudStatus();
  const tenants = cloud.tenants;

  return `
    <div class="gate">
      <div class="gw">
        ${GATE_BRAND_HTML}
        <section class="gf">
          <div>
            <h2>${greeting}</h2>
            <p class="k">${escapeHtml(cloud.tenantName)} · Who is unlocking the books?</p>
            ${
              tenants.length > 1
                ? `<div style="margin-top:10px">
                    <select id="unlock-tenant-switch" aria-label="Switch workspace">
                      ${tenants
                        .map(
                          (t) =>
                            `<option value="${escapeHtml(t.id)}" ${t.id === cloud.ledgerId ? 'selected' : ''}>${escapeHtml(t.name)} (${escapeHtml(t.id)})</option>`
                        )
                        .join('')}
                    </select>
                  </div>`
                : ''
            }
            <div class="ocs">
              ${owners
                .map(
                  (o) => `
                  <button type="button" class="oc ${o.id === selectedId ? 'on' : ''}" data-owner-id="${escapeHtml(o.id)}">
                    <span class="av2">${escapeHtml(o.name[0]?.toUpperCase() ?? '?')}</span>
                    <b>${escapeHtml(o.name)}</b>
                  </button>`
                )
                .join('')}
            </div>
            <input type="hidden" id="lo" value="${escapeHtml(selectedId)}">
            <label for="lp">Password</label>
            <div class="pw">
              <input id="lp" type="password" autocomplete="current-password" enterkeyhint="go">
              <button type="button" class="eye" id="toggle-pw-btn">Show</button>
            </div>
            <button type="button" class="b go" id="lb">Unlock</button>
            <p style="text-align:center;margin-top:14px">
              <a href="#" id="forgot-pw-link">Forgot password?</a>
              &nbsp;·&nbsp;
              <a href="#" id="new-tenant-link">+ New workspace</a>
              ${isSupabaseConfigured() ? '&nbsp;·&nbsp;<a href="#" id="signin-other-link">Sign in with email</a>' : ''}
            </p>
            <div class="lk">${LOCK_ICON}<span>Encrypted on this device · locks automatically when idle</span></div>
          </div>
        </section>
      </div>
    </div>
  `;
}

export function bindUnlockGate(root: HTMLElement): void {
  const ownerInput = qs<HTMLInputElement>('#lo', root);
  const pwInput = qs<HTMLInputElement>('#lp', root);
  const loginBtn = qs<HTMLButtonElement>('#lb', root);
  const toggleBtn = qs<HTMLButtonElement>('#toggle-pw-btn', root);

  const attemptLogin = () => {
    if (!ownerInput || !pwInput) return;
    void loginWithOwner(ownerInput.value, pwInput.value, loginBtn);
  };

  qs<HTMLSelectElement>('#unlock-tenant-switch', root)?.addEventListener('change', async (e) => {
    const id = (e.target as HTMLSelectElement).value;
    if (!id) return;
    const vault = await selectActiveTenant(id);
    store.vault = vault;
    store.state = createBlankState(vault?.owners ?? []);
    triggerRender();
  });

  qsa<HTMLButtonElement>('.oc', root).forEach((card) => {
    card.addEventListener('click', () => {
      if (ownerInput) ownerInput.value = card.dataset.ownerId ?? '';
      qsa('.oc', root).forEach((c) => c.classList.toggle('on', c === card));
      pwInput?.focus();
    });
  });

  toggleBtn?.addEventListener('click', () => {
    if (!pwInput || !toggleBtn) return;
    pwInput.type = pwInput.type === 'password' ? 'text' : 'password';
    toggleBtn.textContent = pwInput.type === 'password' ? 'Show' : 'Hide';
  });

  pwInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') attemptLogin();
  });

  loginBtn?.addEventListener('click', attemptLogin);

  qs('#forgot-pw-link', root)?.addEventListener('click', (e) => {
    e.preventDefault();
    if (ownerInput) void resetPasswordFlow(ownerInput.value);
  });

  qs('#new-tenant-link', root)?.addEventListener('click', async (e) => {
    e.preventDefault();
    const res = await askModal(
      'New restaurant workspace',
      [{ label: 'Restaurant name', type: 'text', placeholder: 'e.g. Branch 2 Bistro' }],
      { ok: 'Create workspace' }
    );
    if (!Array.isArray(res) || !res[0].trim()) return;
    startNewLocalTenant(res[0].trim());
    store.vault = null;
    store.state = createBlankState();
    triggerRender();
  });

  qs('#signin-other-link', root)?.addEventListener('click', (e) => {
    e.preventDefault();
    setupMode = 'signin';
    store.vault = null;
    store.state = createBlankState();
    triggerRender();
  });

  window.setTimeout(() => pwInput?.focus(), 80);
}
