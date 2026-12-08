import {
  enqueueVaultSave,
  loadVaultEnvelope,
} from '@/core/storage/vaultStorage';
import { generateUuid } from '@/core/utils/format';
import { createBlankState } from '@/domain/ledger';
import type {
  IntegrityCheckResult,
  LedgerState,
  OwnerProfile,
  RouteView,
  TransactionType,
  VaultEnvelope,
} from '@/domain/types';
import { syncLedgerToSupabase } from '@/services/supabase/supabaseSyncService';

export interface ActivityFilters {
  q: string;
  type: string;
  acct: string;
  owner: string;
  page: number;
  size: number;
  from?: string;
  to?: string;
}

export interface AuditFilters {
  q: string;
  a: string;
  o: string;
  from: string;
  to: string;
  page: number;
  size: number;
}

export interface HomeDateFilter {
  from: string;
  to: string;
}

export interface AddDraftState {
  key: string;
  busy: boolean;
  rcp: string;
}

export interface SessionStore {
  vault: VaultEnvelope | null;
  state: LedgerState;
  dek: CryptoKey | null;
  dekRaw: Uint8Array<ArrayBuffer> | null;
  user: OwnerProfile | null;
  view: RouteView;
  addType: TransactionType;
  addDraft: AddDraftState;
  homeFilter: HomeDateFilter;
  activityFilter: ActivityFilters;
  auditFilter: AuditFilters;
  integrityResults: IntegrityCheckResult[];
  lastActivityAt: number;
  /** Bumped on every local mutation; lets background sync detect edits made while it was fetching. */
  mutationSeq: number;
  /** True while local changes have not yet been pushed to the cloud. */
  unsynced: boolean;
  onRender: (() => void) | null;
  onToast: ((msg: string, bad?: boolean) => void) | null;
}

const initialVault = loadVaultEnvelope();

export const store: SessionStore = {
  vault: initialVault,
  state: createBlankState(initialVault?.owners ?? []),
  dek: null,
  dekRaw: null,
  user: null,
  view: 'home',
  addType: 'expense',
  addDraft: { key: generateUuid(), busy: false, rcp: '' },
  homeFilter: { from: '', to: '' },
  activityFilter: { q: '', type: '', acct: '', owner: '', page: 1, size: 25 },
  auditFilter: { q: '', a: '', o: '', from: '', to: '', page: 1, size: 25 },
  integrityResults: [],
  lastActivityAt: Date.now(),
  mutationSeq: 0,
  unsynced: false,
  onRender: null,
  onToast: null,
};

export function notify(message: string, isBad = false): void {
  store.onToast?.(message, isBad);
}

export function triggerRender(): void {
  store.onRender?.();
}

export function resetBlankState(): void {
  store.state = createBlankState(store.vault?.owners ?? []);
}

export function persistState(): boolean {
  if (!store.dek || !store.vault) return true;
  const vault = store.vault;
  const state = store.state;
  const dek = store.dek;
  store.mutationSeq += 1;
  store.unsynced = true;
  enqueueVaultSave(
    dek,
    vault,
    state,
    (err) => {
      notify(`SAVE FAILED (${err.message}). Download an encrypted backup now.`, true);
    },
    () => {
      void syncLedgerToSupabase(vault, state, dek).then((res) => {
        if (res.ok) store.unsynced = false;
        if (res.mergedState) {
          store.state = res.mergedState;
          triggerRender();
        }
      });
    }
  );
  return true;
}

/** Atomic in-memory mutation: rolls back to snapshot if the mutator throws. */
export function commitMutation(mutator: () => void): boolean {
  const snapshot = JSON.stringify(store.state);
  try {
    mutator();
    if (persistState()) return true;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    notify(message, true);
  }
  store.state = JSON.parse(snapshot) as LedgerState;
  return false;
}
