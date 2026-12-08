import { CRYPTO_CONFIG } from '@/config/constants';
import {
  acceptInvite,
  clearPendingInvite,
  type PendingInvite,
} from '@/services/inviteService';
import { notify, triggerRender } from '@/state/store';
import { GATE_BRAND_HTML, LOCK_ICON } from '@/ui/components/icons';
import { qs } from '@/ui/helpers/dom';

export function renderJoinInviteGate(): string {
  const min = CRYPTO_CONFIG.MIN_PASSWORD_LENGTH;
  return `
    <div class="gate">
      <div class="gw">
        ${GATE_BRAND_HTML}
        <section class="gf">
          <div>
            <h2>You’ve been invited</h2>
            <p class="k" style="margin-bottom:14px">Create your own login to share the restaurant’s books.</p>
            <label for="ji-name">Your name</label>
            <input id="ji-name" autocomplete="name" maxlength="40">
            <label for="ji-email">Email (your sign-in ID)</label>
            <input id="ji-email" type="email" autocomplete="email">
            <label for="ji-pw">Password (min ${min} characters)</label>
            <input id="ji-pw" type="password" autocomplete="new-password">
            <div class="warn">This one password signs you in and unlocks the encrypted books. If you forget it, ask the other owner to help.</div>
            <button type="button" class="b go" id="ji-go">Create my login</button>
            <p style="text-align:center;margin-top:14px"><a href="#" id="ji-cancel">Cancel</a></p>
            <div class="lk">${LOCK_ICON}<span>End-to-end encrypted · this link works once</span></div>
          </div>
        </section>
      </div>
    </div>
  `;
}

export function bindJoinInviteGate(root: HTMLElement, invite: PendingInvite): void {
  const btn = qs<HTMLButtonElement>('#ji-go', root);
  const val = (id: string) => qs<HTMLInputElement>(id, root)?.value ?? '';

  btn?.addEventListener('click', async () => {
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = 'Setting up…';
    const err = await acceptInvite(invite, {
      name: val('#ji-name'),
      email: val('#ji-email'),
      password: val('#ji-pw'),
    });
    if (err) {
      notify(err, true);
      btn.disabled = false;
      btn.textContent = 'Create my login';
    }
  });

  qs('#ji-cancel', root)?.addEventListener('click', (e) => {
    e.preventDefault();
    clearPendingInvite();
    triggerRender();
  });
}
