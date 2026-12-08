import { escapeHtml } from '@/core/utils/format';
import type { OwnerProfile, RouteView } from '@/domain/types';
import { getCloudStatus } from '@/services/supabase/supabaseSyncService';
import { DESKTOP_NAV_ITEMS, LOCK_ICON, NAV_ITEMS } from './icons';

export function renderAppShell(
  user: OwnerProfile,
  activeView: RouteView,
  contentHtml: string
): string {
  const tenantName = getCloudStatus().tenantName || 'Restaurant Ledger';
  const desktopNav = DESKTOP_NAV_ITEMS.map(
    ([key, label]) =>
      `<button type="button" class="${activeView === key ? 'on' : ''}" data-nav="${key}">${label}</button>`
  ).join('');

  const mobileNav = NAV_ITEMS.map(([key, label, icon]) => {
    const isMoreSection =
      key === 'more' && (activeView === 'accounts' || activeView === 'audit' || activeView === 'more');
    const isActive = activeView === key || isMoreSection;
    const cls = `${key === 'add' ? 'plus' : ''} ${isActive ? 'on' : ''}`.trim();
    return `<button type="button" class="${cls}" aria-label="${label}" data-nav="${key}">${icon}${key === 'add' ? '' : label}</button>`;
  }).join('');

  return `
    <header>
      <div class="hw">
        <h1>${escapeHtml(tenantName)}</h1>
        <nav class="dn">${desktopNav}</nav>
        <div class="ub">
          <button type="button" class="lockbtn" data-action="logout" aria-label="Lock and sign out" title="Lock and sign out">${LOCK_ICON}</button>
          <span class="who" title="${escapeHtml(user.name)}">${escapeHtml(user.name[0]?.toUpperCase() ?? '?')}</span>
        </div>
      </div>
    </header>
    <main>${contentHtml}</main>
    <nav class="bn">${mobileNav}</nav>
  `;
}
