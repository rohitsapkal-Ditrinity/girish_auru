import { SESSION_TIMEOUTS, STORAGE_KEYS } from '@/config/constants';
import { getActiveTenantId } from '@/core/storage/vaultStorage';
import type { VaultEnvelope } from '@/domain/types';
import { notify, store } from '@/state/store';
import { logoutSession } from './authService';

let hiddenAt = 0;

export function registerSessionWatchers(): void {
  (['click', 'keydown', 'touchstart'] as const).forEach((eventName) => {
    document.addEventListener(
      eventName,
      () => {
        store.lastActivityAt = Date.now();
      },
      { passive: true }
    );
  });

  window.setInterval(() => {
    if (store.user && Date.now() - store.lastActivityAt > SESSION_TIMEOUTS.IDLE_MS) {
      notify('Locked after 10 minutes idle.');
      logoutSession();
    }
  }, SESSION_TIMEOUTS.IDLE_POLL_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAt = Date.now();
    } else if (store.user && hiddenAt && Date.now() - hiddenAt > SESSION_TIMEOUTS.HIDDEN_MS) {
      logoutSession();
      notify('Locked while the app was in the background.');
    }
  });

  window.addEventListener('storage', (event) => {
    const activeKey = `${STORAGE_KEYS.VAULT}:${getActiveTenantId()}`;
    if ((event.key === activeKey || event.key === STORAGE_KEYS.VAULT) && store.user) {
      store.vault = event.newValue ? (JSON.parse(event.newValue) as VaultEnvelope) : null;
      logoutSession();
      notify('Data changed in another tab. Locked for safety.', true);
    }
  });
}
