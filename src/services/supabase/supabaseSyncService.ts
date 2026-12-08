import { isSupabaseConfigured } from '@/config/env';
import { sealAuditChain } from '@/core/crypto/hashChain';
import { decodeUtf8, encodeUtf8, openBytes, sealBytes } from '@/core/crypto/webCrypto';
import {
  getActiveTenantId,
  listLocalTenants,
  loadVaultEnvelope,
  saveLocalTenants,
  saveVaultEnvelope,
  setActiveTenantId,
  upsertLocalTenant,
} from '@/core/storage/vaultStorage';
import { generateUuid } from '@/core/utils/format';
import { mergeLedgerStates } from '@/domain/merge';
import type {
  LedgerState,
  TenantInfo,
  TenantMember,
  VaultEnvelope,
} from '@/domain/types';
import { getSupabaseClient } from './supabaseClient';

export type CloudSyncState =
  | 'unconfigured'
  | 'signed_out'
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'error';

export interface CloudStatus {
  state: CloudSyncState;
  email: string | null;
  myUserId: string | null;
  myRole: TenantMember['role'] | null;
  ledgerId: string;
  tenantName: string;
  inviteCode: string | null;
  revision: number;
  tenants: TenantInfo[];
  members: TenantMember[];
  lastSyncedAt: string | null;
  errorMessage: string | null;
}

const REVISION_KEY_PREFIX = 'rfm_rev:';

function getStoredRevision(ledgerId: string): number {
  return Number(localStorage.getItem(REVISION_KEY_PREFIX + ledgerId) ?? '0') || 0;
}

function setStoredRevision(ledgerId: string, rev: number): void {
  localStorage.setItem(REVISION_KEY_PREFIX + ledgerId, String(rev));
}

const activeId = getActiveTenantId();
const cachedTenants = listLocalTenants();
const activeCached = cachedTenants.find((t) => t.id === activeId);

const cloudStatus: CloudStatus = {
  state: isSupabaseConfigured() ? 'signed_out' : 'unconfigured',
  email: null,
  myUserId: null,
  myRole: null,
  ledgerId: activeId,
  tenantName: activeCached?.name ?? 'Restaurant Ledger',
  inviteCode: null, // shown once after creation; never stored on disk
  revision: getStoredRevision(activeId),
  tenants: cachedTenants,
  members: [],
  lastSyncedAt: null,
  errorMessage: null,
};

let statusListener: (() => void) | null = null;

export function onCloudStatusChange(cb: () => void): void {
  statusListener = cb;
}

export function getCloudStatus(): CloudStatus {
  const currentId = getActiveTenantId();
  const localTenants = listLocalTenants();
  const merged = new Map<string, TenantInfo>();
  localTenants.forEach((t) => merged.set(t.id, t));
  cloudStatus.tenants.forEach((t) => merged.set(t.id, { ...merged.get(t.id), ...t }));
  const current = merged.get(currentId);
  return {
    ...cloudStatus,
    ledgerId: currentId,
    tenantName: current?.name ?? cloudStatus.tenantName,
    tenants: [...merged.values()],
  };
}

function updateCloudStatus(patch: Partial<CloudStatus>): void {
  Object.assign(cloudStatus, patch);
  statusListener?.();
}

export function setActiveTenantMetadata(name: string): void {
  const id = getActiveTenantId();
  upsertLocalTenant({ id, name });
  updateCloudStatus({ ledgerId: id, tenantName: name });
}


/** Turns backend errors into short, safe messages (no table names, SQL or stack details). */
function friendlyError(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const msg = (err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err)) || '';
  if (msg.includes('too_many_attempts')) return 'Too many wrong codes. Wait 15 minutes and try again.';
  if (msg.includes('revision_conflict')) return 'Another partner saved at the same time. Please sync again.';
  if (msg.includes('forbidden')) return 'You do not have permission to do that.';
  if (msg.includes('auth_required') || msg.includes('JWT')) return 'Please sign in first.';
  if (msg.includes('cannot_remove_owner')) return 'The owner cannot be removed.';
  if (msg.includes('owner_cannot_leave')) return 'Owners cannot leave. Delete the workspace instead.';
  if (/failed to fetch|network/i.test(msg)) return 'Network problem. Check your connection.';
  return fallback;
}

export const CLOUD_PASSWORD_MIN = 12;

export function mergeEnvelopeOwners(local: VaultEnvelope, remote: VaultEnvelope): void {
  const have = new Set(local.owners.map((o) => o.id));
  remote.owners.forEach((o) => {
    if (!have.has(o.id)) local.owners.push(o);
  });
  if (!local.rec && remote.rec) local.rec = remote.rec;

  // Pending invites: union, minus accepted (tombstoned) and expired ones.
  const used = new Set([...(local.usedInvites ?? []), ...(remote.usedInvites ?? [])]);
  const byId = new Map<string, NonNullable<VaultEnvelope['invites']>[number]>();
  [...(remote.invites ?? []), ...(local.invites ?? [])].forEach((i) => byId.set(i.id, i));
  const now = Date.now();
  local.usedInvites = [...used].slice(-50);
  local.invites = [...byId.values()].filter((i) => !used.has(i.id) && i.exp > now);
}

export async function refreshCloudSession(): Promise<void> {
  const sb = getSupabaseClient();
  const currentId = getActiveTenantId();
  if (!sb) {
    updateCloudStatus({ state: 'unconfigured', email: null, ledgerId: currentId });
    return;
  }

  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) {
    updateCloudStatus({
      state: 'signed_out',
      email: null,
      myUserId: null,
      myRole: null,
      ledgerId: currentId,
      members: [],
    });
    return;
  }

  if (data.user.email) localStorage.setItem('rfm_cloud_email', data.user.email);

  // Fetch all workspaces this user is a member of (invite hashes are never readable)
  const { data: ledgerRows } = await sb
    .from('ledgers')
    .select('id, name')
    .order('updated_at', { ascending: false });

  const tenants: TenantInfo[] = (ledgerRows ?? []).map((r) => ({
    id: r.id as string,
    name: (r.name as string) || 'Restaurant Ledger',
  }));

  if (tenants.length) {
    const existingLocal = listLocalTenants();
    const mergedMap = new Map<string, TenantInfo>();
    existingLocal.forEach((t) => mergedMap.set(t.id, t));
    tenants.forEach((t) => mergedMap.set(t.id, { ...mergedMap.get(t.id), ...t }));
    saveLocalTenants([...mergedMap.values()]);
  }

  const activeRow = tenants.find((t) => t.id === currentId);

  // Fetch members of current workspace
  const { data: memberRows } = await sb
    .from('ledger_members')
    .select('user_id, email, role, joined_at')
    .eq('ledger_id', currentId);

  const members: TenantMember[] = (memberRows ?? []).map((m) => ({
    userId: m.user_id as string,
    email: (m.email as string) || 'Member',
    role: (m.role as TenantMember['role']) || 'partner',
    joinedAt: m.joined_at as string,
  }));
  const mine = members.find((m) => m.userId === data.user.id);

  updateCloudStatus({
    state: cloudStatus.lastSyncedAt ? 'synced' : 'idle',
    email: data.user.email ?? null,
    myUserId: data.user.id,
    myRole: mine?.role ?? null,
    ledgerId: currentId,
    tenantName: activeRow?.name ?? cloudStatus.tenantName,
    tenants,
    members,
    errorMessage: null,
  });
}

export async function signInSupabase(email: string, password: string): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) {
    return 'Online sync is not available right now.';
  }

  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) return 'Sign-in failed. Check your email and password.';

  updateCloudStatus({
    state: 'idle',
    email: data.user?.email ?? email,
    errorMessage: null,
  });
  await refreshCloudSession();
  return null;
}

export async function signUpSupabase(email: string, password: string): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) {
    return 'Online sync is not available right now.';
  }
  if (password.length < CLOUD_PASSWORD_MIN) {
    return `Cloud password must be at least ${CLOUD_PASSWORD_MIN} characters.`;
  }

  const { data, error } = await sb.auth.signUp({ email, password });
  if (error) return 'Could not create the account. Try a different email or a stronger password.';

  updateCloudStatus({
    state: data.session ? 'idle' : 'signed_out',
    email: data.user?.email ?? email,
    errorMessage: null,
  });
  if (data.session) await refreshCloudSession();
  return null;
}

export async function signOutSupabase(): Promise<void> {
  const sb = getSupabaseClient();
  if (sb) await sb.auth.signOut();
  updateCloudStatus({
    state: 'signed_out',
    email: null,
    myUserId: null,
    myRole: null,
    inviteCode: null,
    lastSyncedAt: null,
    members: [],
  });
}

/** Owner only. The server creates a random one-time code that expires in 24 hours. */
export async function createOrRotateInviteCode(): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc('create_invite', { p_ledger_id: getActiveTenantId() });
  if (error || typeof data !== 'string') return null;
  updateCloudStatus({ inviteCode: data });
  return data;
}

export async function joinTenantByInviteCode(
  code: string
): Promise<{ ledgerId: string; vault: VaultEnvelope | null; error?: string }> {
  const sb = getSupabaseClient();
  if (!sb) return { ledgerId: '', vault: null, error: 'Online sync is not available right now.' };

  const { data: ledgerId, error } = await sb.rpc('join_ledger_by_invite', { code: code.trim() });

  if (error) return { ledgerId: '', vault: null, error: friendlyError(error, 'Could not join.') };
  if (!ledgerId) return { ledgerId: '', vault: null, error: 'Invalid or expired invite code.' };

  const targetId = String(ledgerId);
  setActiveTenantId(targetId);

  const vault = await pullVaultFromSupabase(targetId);
  await refreshCloudSession();
  return { ledgerId: targetId, vault };
}

export async function renameActiveTenant(newName: string): Promise<boolean> {
  const clean = newName.trim().slice(0, 60);
  if (!clean) return false;
  const ledgerId = getActiveTenantId();
  setActiveTenantMetadata(clean);

  const sb = getSupabaseClient();
  if (sb && cloudStatus.myRole === 'owner') {
    await sb.rpc('rename_ledger', { p_ledger_id: ledgerId, p_name: clean });
    await refreshCloudSession();
  }
  return true;
}

/** Owner only: remove a partner. They lose cloud access immediately. */
export async function removeMember(userId: string): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return 'Online sync is not available right now.';
  const { error } = await sb.rpc('remove_ledger_member', {
    p_ledger_id: getActiveTenantId(),
    p_user_id: userId,
  });
  if (error) return friendlyError(error);
  await refreshCloudSession();
  return null;
}

export async function setMemberRole(
  userId: string,
  role: 'partner' | 'accountant'
): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return 'Online sync is not available right now.';
  const { error } = await sb.rpc('set_member_role', {
    p_ledger_id: getActiveTenantId(),
    p_user_id: userId,
    p_role: role,
  });
  if (error) return friendlyError(error);
  await refreshCloudSession();
  return null;
}

/** Non-owners: leave this workspace (loses cloud access; the on-device copy is kept). */
export async function leaveCloudWorkspace(): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return 'Online sync is not available right now.';
  const { error } = await sb.rpc('leave_ledger', { p_ledger_id: getActiveTenantId() });
  if (error) return friendlyError(error);
  await refreshCloudSession();
  return null;
}

/** Owner only: permanently deletes this workspace's cloud copy (the on-device copy is kept). */
export async function deleteCloudWorkspace(): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return 'Online sync is not available right now.';
  const id = getActiveTenantId();
  const { error } = await sb.rpc('delete_ledger', { p_ledger_id: id });
  if (error) return friendlyError(error);
  localStorage.removeItem(REVISION_KEY_PREFIX + id);
  await refreshCloudSession();
  return null;
}

/** Permanently deletes the cloud account and every workspace it owns. */
export async function deleteMyCloudAccount(): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return 'Online sync is not available right now.';
  const { error } = await sb.rpc('delete_my_account');
  if (error) return friendlyError(error);
  await sb.auth.signOut();
  updateCloudStatus({
    state: 'signed_out',
    email: null,
    myUserId: null,
    myRole: null,
    inviteCode: null,
    lastSyncedAt: null,
    members: [],
    tenants: [],
  });
  return null;
}

export function startNewLocalTenant(name: string): string {
  const clean = name.trim().slice(0, 60) || 'Restaurant Ledger';
  const newId = `L-${generateUuid().replace(/-/g, '').slice(0, 16).toUpperCase()}`;
  setActiveTenantId(newId);
  upsertLocalTenant({ id: newId, name: clean, role: 'owner' });
  updateCloudStatus({
    ledgerId: newId,
    tenantName: clean,
    inviteCode: null,
    revision: 0,
    members: [],
  });
  return newId;
}

export async function selectActiveTenant(tenantId: string): Promise<VaultEnvelope | null> {
  setActiveTenantId(tenantId);
  updateCloudStatus({ inviteCode: null });
  let vault = loadVaultEnvelope(tenantId);
  if (!vault) {
    vault = await pullVaultFromSupabase(tenantId);
  }
  await refreshCloudSession();
  return vault;
}

/**
 * Conflict-safe sync. ONLY the encrypted vault snapshot leaves the device.
 * The server saves it atomically and rejects the write if someone else saved first;
 * in that case we pull, merge and retry.
 */
export async function syncLedgerToSupabase(
  vault: VaultEnvelope,
  state: LedgerState,
  dek?: CryptoKey | null
): Promise<{ ok: boolean; mergedState?: LedgerState }> {
  const sb = getSupabaseClient();
  if (!sb) return { ok: false };

  const { data: userRes } = await sb.auth.getUser();
  if (!userRes.user) {
    updateCloudStatus({ state: 'signed_out', email: null });
    return { ok: false };
  }

  const ledgerId = getActiveTenantId();
  const tenantName =
    listLocalTenants().find((t) => t.id === ledgerId)?.name ??
    cloudStatus.tenantName ??
    'Restaurant Ledger';

  updateCloudStatus({ state: 'syncing', ledgerId, errorMessage: null });

  try {
    let workingState = state;
    let mergedHappened = false;

    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: remoteSnap, error: readErr } = await sb
        .from('vault_snapshots')
        .select('revision, envelope')
        .eq('ledger_id', ledgerId)
        .maybeSingle();
      if (readErr) throw readErr;

      const remoteRev = Number(remoteSnap?.revision ?? 0);
      const localRev = getStoredRevision(ledgerId);

      if (remoteSnap?.envelope && remoteRev > localRev) {
        // A partner saved newer data. We must be able to decrypt and merge it, never overwrite it.
        if (!dek) throw new Error('Unlock the ledger to merge a partner’s newer changes.');
        const remoteVault = remoteSnap.envelope as VaultEnvelope;
        if (remoteVault.data) {
          const remoteJson = decodeUtf8(await openBytes(dek, remoteVault.data));
          const remoteState = JSON.parse(remoteJson) as LedgerState;
          workingState = mergeLedgerStates(workingState, remoteState);
          mergeEnvelopeOwners(vault, remoteVault);
          await sealAuditChain(workingState.audit);
          vault.data = await sealBytes(dek, encodeUtf8(JSON.stringify(workingState)));
          saveVaultEnvelope(vault, ledgerId);
          mergedHappened = true;
        }
      }

      const { data: nextRevision, error: pushErr } = await sb.rpc('push_vault_snapshot', {
        p_ledger_id: ledgerId,
        p_name: tenantName,
        p_expected_revision: remoteRev,
        p_envelope: vault,
      });

      if (pushErr) {
        if (String(pushErr.message).includes('revision_conflict') && attempt < 2) continue;
        throw pushErr;
      }

      const rev = Number(nextRevision);
      setStoredRevision(ledgerId, rev);
      upsertLocalTenant({ id: ledgerId, name: tenantName, revision: rev });
      updateCloudStatus({
        state: 'synced',
        revision: rev,
        lastSyncedAt: new Date().toISOString(),
        errorMessage: null,
      });
      await refreshCloudSession();
      return { ok: true, mergedState: mergedHappened ? workingState : undefined };
    }
    throw new Error('revision_conflict');
  } catch (err: unknown) {
    updateCloudStatus({ state: 'error', errorMessage: friendlyError(err, 'Sync failed. Your data is safe on this device.') });
    return { ok: false };
  }
}

/** Pulls the encrypted vault snapshot for the given (or active) workspace from Supabase. */
export async function pullVaultFromSupabase(
  targetLedgerId?: string
): Promise<VaultEnvelope | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;

  const { data: userRes } = await sb.auth.getUser();
  if (!userRes.user) return null;

  let query = sb
    .from('vault_snapshots')
    .select('ledger_id, revision, envelope');

  if (targetLedgerId) {
    query = query.eq('ledger_id', targetLedgerId);
  } else {
    query = query.order('updated_at', { ascending: false }).limit(1);
  }

  const { data, error } = await query.maybeSingle();
  if (error || !data?.envelope) return null;

  const envelope = data.envelope as VaultEnvelope;
  if (envelope.v !== 2 || !Array.isArray(envelope.owners) || !envelope.data) {
    return null;
  }

  const ledgerId = data.ledger_id as string;
  const revision = Number(data.revision ?? 1);
  setActiveTenantId(ledgerId);
  setStoredRevision(ledgerId, revision);
  saveVaultEnvelope(envelope, ledgerId);

  const { data: ledgerMeta } = await sb
    .from('ledgers')
    .select('name')
    .eq('id', ledgerId)
    .maybeSingle();

  const name = (ledgerMeta?.name as string) || 'Restaurant Ledger';
  upsertLocalTenant({ id: ledgerId, name, revision });

  updateCloudStatus({
    state: 'synced',
    ledgerId,
    tenantName: name,
    revision,
    lastSyncedAt: new Date().toISOString(),
    errorMessage: null,
  });

  return envelope;
}

/** Pulls and merges remote changes right after unlocking on a device. */
export async function pullAndMergeOnUnlock(
  dek: CryptoKey,
  localVault: VaultEnvelope,
  localState: LedgerState
): Promise<LedgerState | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;

  const { data: userRes } = await sb.auth.getUser();
  if (!userRes.user) return null;

  const ledgerId = getActiveTenantId();
  const { data: remoteSnap } = await sb
    .from('vault_snapshots')
    .select('revision, envelope')
    .eq('ledger_id', ledgerId)
    .maybeSingle();

  if (!remoteSnap?.envelope) return null;

  const remoteRev = Number(remoteSnap.revision ?? 0);
  const localRev = getStoredRevision(ledgerId);
  if (remoteRev <= localRev) return null;

  const remoteVault = remoteSnap.envelope as VaultEnvelope;
  if (!remoteVault.data) return null;

  const remoteJson = decodeUtf8(await openBytes(dek, remoteVault.data));
  const remoteState = JSON.parse(remoteJson) as LedgerState;
  const merged = mergeLedgerStates(localState, remoteState);
  mergeEnvelopeOwners(localVault, remoteVault);

  await sealAuditChain(merged.audit);
  localVault.data = await sealBytes(dek, encodeUtf8(JSON.stringify(merged)));
  saveVaultEnvelope(localVault, ledgerId);
  setStoredRevision(ledgerId, remoteRev);
  updateCloudStatus({
    state: 'synced',
    revision: remoteRev,
    lastSyncedAt: new Date().toISOString(),
  });

  return merged;
}

/**
 * Background pull: fetches the partner's newest snapshot (if any) and merges it into the
 * open session. Returns the merged state, or null when nothing changed / cannot run.
 */
export async function pullAndMergeLatest(
  dek: CryptoKey,
  localVault: VaultEnvelope,
  localState: LedgerState
): Promise<LedgerState | null> {
  try {
    return await pullAndMergeOnUnlock(dek, localVault, localState);
  } catch {
    return null; // transient network / decrypt problem: try again on the next tick
  }
}
