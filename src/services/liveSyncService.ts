import { SYNC } from '@/config/constants';
import { store, triggerRender, notify } from '@/state/store';
import {
  pullAndMergeLatest,
  syncLedgerToSupabase,
} from '@/services/supabase/supabaseSyncService';

let timer: number | null = null;
let running = false;

/**
 * Checks the cloud for a partner's newer snapshot and merges it into the open session,
 * so both owners see each other's entries without locking/unlocking.
 */
export async function syncNow(silent = true): Promise<void> {
  if (running) return;
  const { dek, vault, user } = store;
  if (!dek || !vault || !user || document.hidden) return;

  running = true;
  try {
    const seqBefore = store.mutationSeq;
    const merged = await pullAndMergeLatest(dek, vault, store.state);
    if (!merged) return;

    // The user saved something while we were fetching: don't clobber it; retry next tick.
    if (store.mutationSeq !== seqBefore || store.dek !== dek) return;

    store.state = merged;
    if (!silent) notify('Synced latest updates from partner.');
    triggerRender();

    // Only push back if we had local edits the cloud has not seen (prevents ping-pong).
    if (store.unsynced) {
      const res = await syncLedgerToSupabase(vault, store.state, dek);
      if (res.ok) store.unsynced = false;
      if (res.mergedState) {
        store.state = res.mergedState;
        triggerRender();
      }
    }
  } finally {
    running = false;
  }
}

function isTyping(): boolean {
  const el = document.activeElement;
  return !!el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

export function registerLiveSync(): void {
  if (timer !== null) return;

  timer = window.setInterval(() => {
    // Re-rendering while someone is filling a form would wipe what they typed.
    if (store.view === 'add' && isTyping()) return;
    void syncNow(true);
  }, SYNC.POLL_MS);

  const onWake = () => void syncNow(true);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) onWake();
  });
  window.addEventListener('focus', onWake);
  window.addEventListener('online', onWake);
}
