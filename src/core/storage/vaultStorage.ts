import { STORAGE_KEYS } from '@/config/constants';
import type { LedgerState, TenantInfo, VaultEnvelope } from '@/domain/types';
import { encodeUtf8, sealBytes } from '@/core/crypto/webCrypto';
import { sealAuditChain } from '@/core/crypto/hashChain';
import { generateUuid } from '@/core/utils/format';

export interface LockoutState {
  n: number;
  until: number;
}

const ACTIVE_TENANT_KEY = 'rfm_active_tenant';
const TENANT_LIST_KEY = 'rfm_tenants';
const LEGACY_LEDGER_ID_KEY = 'rfm_ledger_id';

function vaultStorageKey(tenantId: string): string {
  return `${STORAGE_KEYS.VAULT}:${tenantId}`;
}

function lastOwnerStorageKey(tenantId: string): string {
  return `${STORAGE_KEYS.LAST_OWNER}:${tenantId}`;
}

/** Migrates pre-multi-tenant `rfm_v2` storage into tenant-scoped keys without data loss. */
function migrateLegacyVaultIfNeeded(): void {
  const legacyRaw = localStorage.getItem(STORAGE_KEYS.VAULT);
  if (!legacyRaw) return;

  const existingId =
    localStorage.getItem(ACTIVE_TENANT_KEY) ||
    localStorage.getItem(LEGACY_LEDGER_ID_KEY) ||
    `L-${generateUuid().replace(/-/g, '').slice(0, 16).toUpperCase()}`;

  if (!localStorage.getItem(vaultStorageKey(existingId))) {
    localStorage.setItem(vaultStorageKey(existingId), legacyRaw);
  }
  localStorage.setItem(ACTIVE_TENANT_KEY, existingId);

  const legacyLast = localStorage.getItem(STORAGE_KEYS.LAST_OWNER);
  if (legacyLast && !localStorage.getItem(lastOwnerStorageKey(existingId))) {
    localStorage.setItem(lastOwnerStorageKey(existingId), legacyLast);
  }

  const list = listLocalTenants();
  if (!list.some((t) => t.id === existingId)) {
    list.push({ id: existingId, name: 'Restaurant Ledger', role: 'owner' });
    saveLocalTenants(list);
  }

  localStorage.removeItem(STORAGE_KEYS.VAULT);
  localStorage.removeItem(STORAGE_KEYS.LAST_OWNER);
}

export function getActiveTenantId(): string {
  migrateLegacyVaultIfNeeded();
  let id = localStorage.getItem(ACTIVE_TENANT_KEY);
  if (!id) {
    id = localStorage.getItem(LEGACY_LEDGER_ID_KEY) || `L-${generateUuid().replace(/-/g, '').slice(0, 16).toUpperCase()}`;
    localStorage.setItem(ACTIVE_TENANT_KEY, id);
  }
  return id;
}

export function setActiveTenantId(tenantId: string): void {
  localStorage.setItem(ACTIVE_TENANT_KEY, tenantId);
  localStorage.setItem(LEGACY_LEDGER_ID_KEY, tenantId);
}

export function listLocalTenants(): TenantInfo[] {
  try {
    const raw = localStorage.getItem(TENANT_LIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as TenantInfo[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalTenants(tenants: TenantInfo[]): void {
  const dedup = new Map<string, TenantInfo>();
  tenants.forEach((t) => dedup.set(t.id, { ...t, inviteCode: undefined }));
  localStorage.setItem(TENANT_LIST_KEY, JSON.stringify([...dedup.values()]));
}

export function upsertLocalTenant(tenant: TenantInfo): void {
  const list = listLocalTenants();
  const idx = list.findIndex((t) => t.id === tenant.id);
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...tenant };
  } else {
    list.push(tenant);
  }
  saveLocalTenants(list);
}

export function loadVaultEnvelope(tenantId: string = getActiveTenantId()): VaultEnvelope | null {
  migrateLegacyVaultIfNeeded();
  const raw = localStorage.getItem(vaultStorageKey(tenantId));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as VaultEnvelope;
  } catch {
    return null;
  }
}

export function saveVaultEnvelope(
  vault: VaultEnvelope,
  tenantId: string = getActiveTenantId()
): void {
  localStorage.setItem(vaultStorageKey(tenantId), JSON.stringify(vault));
}

export function getRawVaultJson(tenantId: string = getActiveTenantId()): string {
  return localStorage.getItem(vaultStorageKey(tenantId)) ?? '';
}

export function clearTenantStorage(tenantId: string = getActiveTenantId()): void {
  localStorage.removeItem(vaultStorageKey(tenantId));
  localStorage.removeItem(lastOwnerStorageKey(tenantId));
  localStorage.removeItem(STORAGE_KEYS.LOCK);
  const remaining = listLocalTenants().filter((t) => t.id !== tenantId);
  saveLocalTenants(remaining);
  if (remaining.length > 0) {
    setActiveTenantId(remaining[0].id);
  } else {
    localStorage.removeItem(ACTIVE_TENANT_KEY);
    sessionStorage.clear();
  }
}

export function loadLockout(): LockoutState {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.LOCK) ?? '{"n":0,"until":0}') as LockoutState;
  } catch {
    return { n: 0, until: 0 };
  }
}

export function saveLockout(lockout: LockoutState): void {
  localStorage.setItem(STORAGE_KEYS.LOCK, JSON.stringify(lockout));
}

export function clearLockout(): void {
  localStorage.removeItem(STORAGE_KEYS.LOCK);
}

export function getLastOwnerId(tenantId: string = getActiveTenantId()): string | null {
  return localStorage.getItem(lastOwnerStorageKey(tenantId));
}

export function setLastOwnerId(ownerId: string, tenantId: string = getActiveTenantId()): void {
  localStorage.setItem(lastOwnerStorageKey(tenantId), ownerId);
}

let writeQueue: Promise<void> = Promise.resolve();

/** Serializes audit hash-chaining, AES-GCM encryption, and localStorage persistence. */
export function enqueueVaultSave(
  dek: CryptoKey,
  vault: VaultEnvelope,
  state: LedgerState,
  onError: (error: Error) => void,
  onSaved?: () => void,
  tenantId: string = getActiveTenantId()
): void {
  writeQueue = writeQueue
    .then(async () => {
      await sealAuditChain(state.audit);
      vault.data = await sealBytes(dek, encodeUtf8(JSON.stringify(state)));
      saveVaultEnvelope(vault, tenantId);
      onSaved?.();
    })
    .catch((err: unknown) => {
      const error = err instanceof Error ? err : new Error(String(err));
      onError(error);
    });
}

export function flushVaultSaveQueue(): Promise<void> {
  return writeQueue;
}
