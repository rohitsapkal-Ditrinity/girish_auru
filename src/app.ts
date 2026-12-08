import { LIMITS } from '@/config/constants';
import { generateUuid } from '@/core/utils/format';
import type { RouteView } from '@/domain/types';
import { bindAccountsView, renderAccountsView } from '@/features/accounts/accountsView';
import { bindActivityView, renderActivityView } from '@/features/activity/activityView';
import { bindAuditView, renderAuditView } from '@/features/audit/auditView';
import {
  bindSetupGate,
  bindUnlockGate,
  renderSetupGate,
  renderUnlockGate,
} from '@/features/auth/gateView';
import { bindJoinInviteGate, renderJoinInviteGate } from '@/features/auth/joinInviteView';
import { bindHomeView, renderHomeView } from '@/features/dashboard/homeView';
import { bindAddEntryView, renderAddEntryView } from '@/features/entry/addEntryView';
import { bindReportsView, renderReportsView } from '@/features/reports/reportsView';
import { bindSettingsView, renderSettingsView } from '@/features/settings/settingsView';
import { logoutSession } from '@/services/authService';
import { getPendingInvite } from '@/services/inviteService';
import { store, triggerRender } from '@/state/store';
import { renderAppShell } from '@/ui/components/shell';
import { qsa } from '@/ui/helpers/dom';

interface ViewModule {
  render: () => string;
  bind: (root: HTMLElement) => void;
}

const VIEW_REGISTRY: Record<RouteView, ViewModule> = {
  home: { render: renderHomeView, bind: bindHomeView },
  list: { render: renderActivityView, bind: bindActivityView },
  add: { render: renderAddEntryView, bind: bindAddEntryView },
  accounts: { render: renderAccountsView, bind: bindAccountsView },
  reports: { render: renderReportsView, bind: bindReportsView },
  audit: { render: renderAuditView, bind: bindAuditView },
  more: { render: renderSettingsView, bind: bindSettingsView },
};

function navigateTo(view: RouteView): void {
  if (view === 'add') {
    store.addDraft = { key: generateUuid(), busy: false, rcp: '' };
  }
  store.view = view;
  triggerRender();
}

export function renderApp(): void {
  const root = document.getElementById('app');
  if (!root) return;

  const isGated = !store.vault || !store.user;
  document.body.classList.toggle('gated', isGated);

  const pendingInvite = store.user ? null : getPendingInvite();
  if (pendingInvite) {
    document.body.classList.add('gated');
    root.innerHTML = renderJoinInviteGate();
    bindJoinInviteGate(root, pendingInvite);
    return;
  }

  if (!store.vault) {
    root.innerHTML = renderSetupGate();
    bindSetupGate(root);
    return;
  }

  if (!store.user) {
    root.innerHTML = renderUnlockGate();
    bindUnlockGate(root);
    return;
  }

  const active = VIEW_REGISTRY[store.view];
  root.innerHTML = renderAppShell(store.user, store.view, active.render());

  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type]), textarea').forEach((el) => {
    el.maxLength = el.tagName === 'TEXTAREA' ? LIMITS.MAX_NOTES_LEN : LIMITS.MAX_TEXT_LEN;
  });

  qsa<HTMLButtonElement>('[data-nav]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.nav as RouteView | undefined;
      if (target) navigateTo(target);
    });
  });

  root.querySelector('[data-action="logout"]')?.addEventListener('click', () => {
    logoutSession();
  });

  active.bind(root);
}
