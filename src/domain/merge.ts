import type { LedgerState, Transaction } from './types';

function auditSignature(entry: LedgerState['audit'][number]): string {
  return `${entry.ts}|${entry.by}|${entry.a}|${entry.id}|${entry.why}`;
}

/**
 * Deterministically merges a remote cloud LedgerState with concurrent local edits
 * from a second partner device without dropping transactions or colliding IDs.
 */
export function mergeLedgerStates(local: LedgerState, remote: LedgerState): LedgerState {
  // 1. Owners (union by id)
  const ownerMap = new Map(remote.owners.map((o) => [o.id, o]));
  local.owners.forEach((o) => {
    if (!ownerMap.has(o.id)) ownerMap.set(o.id, o);
  });

  // 2. Accounts (union by id)
  const accountMap = new Map(remote.accounts.map((a) => [a.id, a]));
  local.accounts.forEach((a) => {
    if (!accountMap.has(a.id)) accountMap.set(a.id, a);
  });

  // 3. Invert idempotency maps to match local transactions by idempotency key
  const remoteIdByKey = remote.idem ?? {};
  const localKeyById = new Map<string, string>();
  Object.entries(local.idem ?? {}).forEach(([k, txId]) => {
    localKeyById.set(txId, k);
  });

  const mergedTxById = new Map<string, Transaction>();
  remote.tx.forEach((t) => mergedTxById.set(t.id, { ...t }));

  const mergedIdem: Record<string, string> = { ...remoteIdByKey };
  let nextSeq = Math.max(remote.seq, local.seq, remote.tx.length + 1);
  const idRemap = new Map<string, string>();

  // Propagate reversals on existing shared transactions
  local.tx.forEach((localTx) => {
    const existing = mergedTxById.get(localTx.id);
    if (
      existing &&
      localTx.status === 'reversed' &&
      existing.status === 'posted' &&
      localKeyById.get(localTx.id) ===
        Object.keys(remoteIdByKey).find((k) => remoteIdByKey[k] === existing.id)
    ) {
      existing.status = 'reversed';
      existing.upd = localTx.upd;
    }
  });

  // Append locally created transactions not yet present on remote
  local.tx.forEach((localTx) => {
    const idemKey = localKeyById.get(localTx.id);
    if (idemKey && remoteIdByKey[idemKey]) {
      return; // Already exists on remote under remoteIdByKey[idemKey]
    }

    // Check if an identical reversal/system transaction without idem key already exists
    const alreadyOnRemote = remote.tx.some(
      (rt) => rt.id === localTx.id && rt.ts === localTx.ts && rt.type === localTx.type
    );
    if (alreadyOnRemote) return;

    let assignedId = localTx.id;
    if (mergedTxById.has(assignedId)) {
      assignedId = `T${String(nextSeq++).padStart(5, '0')}`;
      idRemap.set(localTx.id, assignedId);
    }

    const cloned: Transaction = {
      ...localTx,
      id: assignedId,
      rev: localTx.rev ? (idRemap.get(localTx.rev) ?? localTx.rev) : localTx.rev,
    };
    mergedTxById.set(assignedId, cloned);
    if (idemKey) mergedIdem[idemKey] = assignedId;
  });

  // 4. Audit trail: preserve sealed remote chain prefix, append unseen local entries unsealed
  const remoteAuditSigs = new Set(remote.audit.map(auditSignature));
  const mergedAudit = remote.audit.map((a) => ({ ...a }));
  local.audit.forEach((entry) => {
    if (!remoteAuditSigs.has(auditSignature(entry))) {
      const remappedId = idRemap.get(entry.id) ?? entry.id;
      const clonedEntry = { ...entry, id: remappedId };
      delete clonedEntry.h; // Re-chain cleanly onto remote tip on save
      mergedAudit.push(clonedEntry);
    }
  });

  // 5. Reconciliations, budgets, categories, last-used defaults
  const reconSigs = new Set(remote.recon.map((r) => `${r.ts}|${r.acc}|${r.by}`));
  const mergedRecon = [...remote.recon];
  local.recon.forEach((r) => {
    if (!reconSigs.has(`${r.ts}|${r.acc}|${r.by}`)) {
      mergedRecon.push(r);
    }
  });

  const mergedCats = [...new Set([...remote.cats, ...local.cats])];
  const mergedBudgets = { ...remote.budgets, ...local.budgets };
  const mergedAccounts = [...accountMap.values()];
  const nextAid = Math.max(remote.aid, local.aid, mergedAccounts.length + 1);

  return {
    owners: [...ownerMap.values()],
    accounts: mergedAccounts,
    tx: [...mergedTxById.values()],
    audit: mergedAudit,
    budgets: mergedBudgets,
    cats: mergedCats,
    recon: mergedRecon,
    seq: nextSeq,
    aid: nextAid,
    idem: mergedIdem,
    last: local.last ?? remote.last,
  };
}
