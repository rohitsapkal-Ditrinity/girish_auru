import { isSupabaseConfigured } from '@/config/env';
import { getRawVaultJson } from '@/core/storage/vaultStorage';
import { escapeHtml } from '@/core/utils/format';
import type { RouteView } from '@/domain/types';
import { runIntegrityVerification } from '@/features/audit/auditView';
import {
  addUserFlow,
  changePasswordFlow,
  eraseAllDataFlow,
  logoutSession,
  rotateRecoveryKeyFlow,
} from '@/services/authService';
import {
  downloadEncryptedBackup,
  restoreEncryptedBackup,
} from '@/services/exportService';
import {
  getCloudStatus,
  removeMember,
  renameActiveTenant,
  setMemberRole,
} from '@/services/supabase/supabaseSyncService';
import { notify, store, triggerRender } from '@/state/store';
import { createInviteLink } from '@/services/inviteService';
import { askModal } from '@/ui/components/modal';
import { qs, qsa } from '@/ui/helpers/dom';

function infoRow(label: string, value: string): string {
  return `<div class="row"><div class="d">${label}</div><div class="a" style="font-weight:500">${value}</div></div>`;
}

export function renderSettingsView(): string {
  const { vault, user, integrityResults } = store;
  const usedBytes = new Blob([getRawVaultJson()]).size;
  const ownersList = (vault?.owners ?? []).map((o) => escapeHtml(o.name)).join(', ');
  const cloud = getCloudStatus();
  const configured = isSupabaseConfigured();

  const isOwner = cloud.myRole === 'owner';
  const roleLabel: Record<string, string> = {
    owner: 'Owner',
    partner: 'Partner · can add & edit',
    accountant: 'Accountant · view only',
  };
  const membersSection = cloud.members.length
    ? `<div class="mem-head">People with access <span class="mem-count">${cloud.members.length}</span></div>
       <div class="mem-list">
         ${cloud.members
           .map((m) => {
             const canManage = isOwner && m.role !== 'owner';
             const isMe = m.userId === cloud.myUserId;
             const initial = escapeHtml((m.email[0] ?? '?').toUpperCase());
             const roleControl = canManage
               ? `<select class="mem-select" data-member-role="${escapeHtml(m.userId)}" aria-label="Role for ${escapeHtml(m.email)}">
                    <option value="partner" ${m.role === 'partner' ? 'selected' : ''}>Partner · can add &amp; edit</option>
                    <option value="accountant" ${m.role === 'accountant' ? 'selected' : ''}>Accountant · view only</option>
                  </select>
                  <button type="button" class="mem-remove" data-member-remove="${escapeHtml(m.userId)}">Remove</button>`
               : `<span class="mem-role ${m.role === 'owner' ? 'is-owner' : ''}">${escapeHtml(roleLabel[m.role] ?? m.role)}</span>`;
             return `<div class="mem">
               <div class="mem-av">${initial}</div>
               <div class="mem-info">
                 <div class="mem-email">${escapeHtml(m.email)}${isMe ? ' <span class="mem-you">You</span>' : ''}</div>
               </div>
               <div class="mem-actions">${roleControl}</div>
             </div>`;
           })
           .join('')}
       </div>`
    : '';

  const syncLine =
    cloud.state === 'error'
      ? `<span class="tag r">Sync problem</span>`
      : cloud.state === 'syncing'
        ? '<span class="tag">Syncing…</span>'
        : cloud.email
          ? '<span class="tag ok">Live sync on</span>'
          : '<span class="tag">Connecting…</span>';

  const teamSection = configured
    ? `
    <h2>Team</h2>
    <div class="card">
      ${infoRow('Restaurant', escapeHtml(cloud.tenantName))}
      ${infoRow('Sync with partner', syncLine)}
      ${cloud.errorMessage ? `<div class="warn" style="margin-top:10px">${escapeHtml(cloud.errorMessage)}</div>` : ''}
      ${membersSection}
      <div class="stack" style="margin-top:12px">
        ${!cloud.myRole || isOwner ? '<button type="button" class="b go" id="set-invite-link">Invite partner with a link</button>' : ''}
        <button type="button" class="b g" id="set-rename-tenant">Rename restaurant</button>
      </div>
    </div>
  `
    : '';

  return `
    <h2>More</h2>
    <div class="card menu">
      <button type="button" data-goto="accounts">Accounts<span>›</span></button>
      <button type="button" data-goto="audit">Audit history<span>›</span></button>
    </div>
    ${teamSection}
    <h2>Security</h2>
    <div class="card">
      ${infoRow('Encryption at rest', 'AES-256-GCM')}
      ${infoRow('Sync', 'Encrypted')}
      ${infoRow('Key derivation', 'PBKDF2-SHA-256, 600k')}
      ${infoRow('Auto-lock', '10 min idle · 2 min hidden')}
      ${infoRow('Audit trail', 'SHA-256 hash chain')}
      ${infoRow('Storage used', `${(usedBytes / 1024).toFixed(0)} KB of ~5 MB`)}
      ${infoRow('Users', ownersList)}
      ${infoRow('Recovery key', vault?.rec ? 'Set' : 'Not set')}
      ${infoRow('Signed in as', escapeHtml(user?.name ?? ''))}
    </div>
    ${
      integrityResults.length
        ? `<div class="card"><h2>Integrity report</h2>${integrityResults
            .map(
              ([ok, msg]) =>
                `<div class="row"><span class="tag ${ok ? 'ok' : 'r'}">${ok ? 'PASS' : 'FAIL'}</span><div class="d">${escapeHtml(msg)}</div></div>`
            )
            .join('')}</div>`
        : ''
    }
    <div class="card stack">
      <button type="button" class="b g" id="set-verify">Run integrity check</button>
      <button type="button" class="b g" id="set-changepw">Change password</button>
      <button type="button" class="b g" id="set-adduser">Add a user</button>
      <button type="button" class="b g" id="set-rec">${vault?.rec ? 'Replace' : 'Create'} recovery key</button>
      <button type="button" class="b g" id="set-backup">Download encrypted backup</button>
      <input type="file" id="rs" accept="application/json" hidden>
      <button type="button" class="b g" id="set-restore">Restore encrypted backup</button>
      <button type="button" class="b g" style="color:var(--ex);border-color:var(--ex)" id="set-erase">Erase workspace (for handover)</button>
      <button type="button" class="b" id="set-logout">Lock and sign out</button>
    </div>
    <p class="k">Backups stay encrypted and need an owner password to open. If both passwords are lost, the data cannot be recovered.</p>
  `;
}

export function bindSettingsView(root: HTMLElement): void {
  qsa<HTMLButtonElement>('[data-goto]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      store.view = btn.dataset.goto as RouteView;
      triggerRender();
    });
  });

  qs('#set-rename-tenant', root)?.addEventListener('click', async () => {
    const current = getCloudStatus().tenantName;
    const res = await askModal(
      'Rename workspace',
      [{ label: 'Restaurant name', type: 'text', value: current }],
      { ok: 'Save name' }
    );
    if (!Array.isArray(res) || !res[0].trim()) return;
    await renameActiveTenant(res[0].trim());
    notify('Workspace renamed.');
    triggerRender();
  });

  qs('#set-invite-link', root)?.addEventListener('click', async () => {
    const link = await createInviteLink();
    if (!link) return;
    const res = await askModal(
      'Send this link to your partner',
      [{ label: 'Invite link', type: 'text', value: link }],
      {
        ok: 'Copy link',
        note: 'Works once and expires in 24 hours. He opens it, picks his name and passwords, and he is in. Send it privately.',
      }
    );
    if (!Array.isArray(res)) return;
    try {
      await navigator.clipboard.writeText(link);
      notify('Link copied. Paste it into WhatsApp or a message.');
    } catch {
      notify('Copy the link from the box and send it.', true);
    }
    triggerRender();
  });

  qs('#set-verify', root)?.addEventListener('click', () => void runIntegrityVerification());
  qs('#set-changepw', root)?.addEventListener('click', () => void changePasswordFlow());
  qs('#set-adduser', root)?.addEventListener('click', () => void addUserFlow());
  qs('#set-rec', root)?.addEventListener('click', () => void rotateRecoveryKeyFlow());
  qs('#set-backup', root)?.addEventListener('click', () => void downloadEncryptedBackup());

  const fileInput = qs<HTMLInputElement>('#rs', root);
  qs('#set-restore', root)?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) restoreEncryptedBackup(file);
  });

  qs('#set-erase', root)?.addEventListener('click', () => void eraseAllDataFlow());
  qs('#set-logout', root)?.addEventListener('click', () => logoutSession());

  qsa<HTMLSelectElement>('[data-member-role]', root).forEach((sel) => {
    sel.addEventListener('change', async () => {
      const err = await setMemberRole(sel.dataset.memberRole ?? '', sel.value as 'partner' | 'accountant');
      notify(err ?? 'Role updated.', Boolean(err));
      triggerRender();
    });
  });

  qsa<HTMLButtonElement>('[data-member-remove]', root).forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!window.confirm('Remove this person? They lose cloud access immediately. Also change your passwords if they knew them.')) return;
      const err = await removeMember(btn.dataset.memberRemove ?? '');
      notify(err ?? 'Member removed.', Boolean(err));
      triggerRender();
    });
  });

}
