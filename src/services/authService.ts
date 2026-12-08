import { CRYPTO_CONFIG, SESSION_TIMEOUTS } from '@/config/constants';
import {
  decodeUtf8,
  deriveAesKey,
  encodeUtf8,
  generateRecoveryCode,
  importRawAesKey,
  normalizeRecoveryCode,
  openBytes,
  randomSalt,
  sealBytes,
} from '@/core/crypto/webCrypto';
import {
  clearLockout,
  clearTenantStorage,
  loadLockout,
  saveLockout,
  saveVaultEnvelope,
  setLastOwnerId,
} from '@/core/storage/vaultStorage';
import { generateUuid } from '@/core/utils/format';
import { appendAudit, createBlankState } from '@/domain/ledger';
import type { LedgerState, VaultEnvelope, VaultRecoveryRecord } from '@/domain/types';
import {
  pullAndMergeOnUnlock,
  setActiveTenantMetadata,
} from '@/services/supabase/supabaseSyncService';
import {
  commitMutation,
  notify,
  resetBlankState,
  store,
  triggerRender,
} from '@/state/store';
import { ensureCloudSession } from '@/services/simpleAuth';
import { askModal, showRecoveryDialog } from '@/ui/components/modal';

async function createRecoveryRecord(
  rawDek: Uint8Array<ArrayBuffer>
): Promise<{ code: string; rec: VaultRecoveryRecord }> {
  const code = generateRecoveryCode();
  const salt = randomSalt();
  const key = await deriveAesKey(normalizeRecoveryCode(code), salt, CRYPTO_CONFIG.PBKDF2_ITERATIONS);
  const wrap = await sealBytes(key, rawDek);
  return {
    code,
    rec: { salt, it: CRYPTO_CONFIG.PBKDF2_ITERATIONS, wrap },
  };
}

export async function setupVault(
  names: string[],
  passwords: string[],
  restaurantName?: string
): Promise<void> {
  const trimmedNames = names.map((n) => n.trim().slice(0, 40));
  if (
    !trimmedNames.length ||
    trimmedNames.some((n) => !n) ||
    passwords.some((p) => p.length < CRYPTO_CONFIG.MIN_PASSWORD_LENGTH)
  ) {
    notify(
      `Enter a name and a password of at least ${CRYPTO_CONFIG.MIN_PASSWORD_LENGTH} characters for each user.`,
      true
    );
    return;
  }

  const uniqueNames = new Set(trimmedNames.map((n) => n.toLowerCase())).size === trimmedNames.length;
  const uniquePasswords = new Set(passwords).size === passwords.length;
  if (!uniqueNames || !uniquePasswords) {
    notify('Each user needs a different name and a different password.', true);
    return;
  }

  const rawDek = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
  const owners: VaultEnvelope['owners'] = [];

  for (let i = 0; i < trimmedNames.length; i++) {
    const salt = randomSalt();
    const wrapKey = await deriveAesKey(passwords[i], salt, CRYPTO_CONFIG.PBKDF2_ITERATIONS);
    owners.push({
      id: `O${i + 1}`,
      name: trimmedNames[i],
      salt,
      it: CRYPTO_CONFIG.PBKDF2_ITERATIONS,
      wrap: await sealBytes(wrapKey, rawDek),
    });
  }

  const dek = await importRawAesKey(rawDek);
  const { code, rec } = await createRecoveryRecord(rawDek);
  const vault: VaultEnvelope = { v: 2, owners, rec, data: null };

  store.vault = vault;
  if (restaurantName?.trim()) {
    setActiveTenantMetadata(restaurantName.trim());
  }
  resetBlankState();
  vault.data = await sealBytes(dek, encodeUtf8(JSON.stringify(store.state)));
  saveVaultEnvelope(vault);

  triggerRender();
  showRecoveryDialog(code);
}

export async function loginWithOwner(
  ownerId: string,
  password: string,
  unlockButton?: HTMLButtonElement | null
): Promise<void> {
  if (!store.vault) return;

  const lockout = loadLockout();
  const now = Date.now();
  if (now < lockout.until) {
    const waitSec = Math.ceil((lockout.until - now) / 1000);
    notify(`Too many attempts. Try again in ${waitSec}s.`, true);
    return;
  }

  const owner = store.vault.owners.find((o) => o.id === ownerId);
  if (!owner) {
    notify('Incorrect owner or password.', true);
    return;
  }

  if (unlockButton) {
    unlockButton.disabled = true;
    unlockButton.textContent = 'Unlocking…';
  }

  try {
    const kdfKey = await deriveAesKey(password, owner.salt, owner.it);
    const rawDek = await openBytes(kdfKey, owner.wrap);
    const dek = await importRawAesKey(rawDek);

    if (!store.vault.data) throw new Error('Missing vault payload');
    const decryptedJson = decodeUtf8(await openBytes(dek, store.vault.data));
    const parsedState = JSON.parse(decryptedJson) as Partial<LedgerState>;

    store.dekRaw = rawDek;
    store.dek = dek;
    store.state = Object.assign(createBlankState(), parsedState);
    store.user = store.state.owners.find((o) => o.id === owner.id) ?? {
      id: owner.id,
      name: owner.name,
    };

    clearLockout();
    setLastOwnerId(owner.id);
    store.lastActivityAt = Date.now();
    store.view = 'home';
    triggerRender();

    // Silently pull and merge newer updates from Supabase if another partner edited on another phone
    void ensureCloudSession(password)
      .then(() => pullAndMergeOnUnlock(dek, store.vault as VaultEnvelope, store.state))
      .then((merged) => {
      if (merged) {
        store.state = merged;
        notify('Synced latest updates from partner.');
        triggerRender();
      }
    });
  } catch {
    lockout.n += 1;
    lockout.until =
      lockout.n >= 3
        ? now + Math.min(SESSION_TIMEOUTS.MAX_LOCKOUT_MS, 1000 * 2 ** lockout.n)
        : 0;
    saveLockout(lockout);
    store.dek = null;
    store.dekRaw = null;
    if (unlockButton) {
      unlockButton.disabled = false;
      unlockButton.textContent = 'Unlock';
    }
    notify('Incorrect owner or password.', true);
  }
}

export function logoutSession(): void {
  store.user = null;
  store.dek = null;
  store.dekRaw = null;
  store.addDraft = { key: generateUuid(), busy: false, rcp: '' };
  store.activityFilter = { q: '', type: '', acct: '', owner: '', page: 1, size: 25 };
  store.view = 'home';
  resetBlankState();
  triggerRender();
}

export async function wipeVaultWithConfirmation(): Promise<void> {
  const confirmation = await askModal(
    'Confirm permanent erase',
    [['Type ERASE to confirm', 'text']],
    {
      ok: 'Erase everything',
      note: 'This permanently erases ALL ledger data for this workspace on this device.',
    }
  );
  if (!Array.isArray(confirmation) || confirmation[0] !== 'ERASE') return;

  clearTenantStorage();
  store.vault = null;
  store.dek = null;
  store.dekRaw = null;
  store.user = null;
  resetBlankState();
  triggerRender();
  notify('Workspace erased. Set up or select a ledger.');
}

export async function eraseAllDataFlow(): Promise<void> {
  if (!store.vault || !store.user) return;
  const result = await askModal('Erase all data', ['Your password'], {
    ok: 'Continue',
    note: 'Use this before handing the app to someone else. All accounts, transactions, logins and the audit trail on this device will be deleted.',
  });
  if (!Array.isArray(result)) return;

  const owner = store.vault.owners.find((o) => o.id === store.user?.id);
  if (!owner) return;

  try {
    await openBytes(await deriveAesKey(result[0], owner.salt, owner.it), owner.wrap);
  } catch {
    notify('Password is incorrect.', true);
    return;
  }

  await wipeVaultWithConfirmation();
}

export async function resetPasswordFlow(selectedOwnerId: string): Promise<void> {
  if (!store.vault) return;
  const target = store.vault.owners.find((o) => o.id === selectedOwnerId);
  if (!target) return;

  const others = store.vault.owners.filter((o) => o !== target);
  const promptLabel = others.length
    ? 'Recovery key, or another user’s password'
    : 'Recovery key';

  const result = await askModal(
    `Reset ${target.name}’s password`,
    [
      promptLabel,
      `New password for ${target.name} (min ${CRYPTO_CONFIG.MIN_PASSWORD_LENGTH})`,
      'Repeat new password',
    ],
    {
      ok: 'Reset password',
      note: 'Enter the recovery key saved when the ledger was created, or another user’s password.',
      extra:
        '<button type="button" class="b g" style="width:100%;margin-top:14px;color:var(--ex);border-color:var(--ex)" data-r="erase">Erase everything and start over</button>',
    }
  );

  if (result === 'erase') {
    await wipeVaultWithConfirmation();
    return;
  }
  if (!Array.isArray(result)) return;

  if (
    result[1].length < CRYPTO_CONFIG.MIN_PASSWORD_LENGTH ||
    result[1] !== result[2]
  ) {
    notify(
      `New passwords must match and be ${CRYPTO_CONFIG.MIN_PASSWORD_LENGTH}+ characters.`,
      true
    );
    return;
  }

  let rawDek: Uint8Array<ArrayBuffer> | null = null;
  for (const peer of others) {
    if (rawDek) break;
    try {
      rawDek = await openBytes(await deriveAesKey(result[0], peer.salt, peer.it), peer.wrap);
    } catch {
      // try next credential
    }
  }

  if (!rawDek && store.vault.rec) {
    try {
      rawDek = await openBytes(
        await deriveAesKey(normalizeRecoveryCode(result[0]), store.vault.rec.salt, store.vault.rec.it),
        store.vault.rec.wrap
      );
    } catch {
      // invalid recovery key
    }
  }

  if (!rawDek) {
    notify('That recovery key or password is not correct.', true);
    return;
  }

  target.salt = randomSalt();
  target.it = CRYPTO_CONFIG.PBKDF2_ITERATIONS;
  target.wrap = await sealBytes(
    await deriveAesKey(result[1], target.salt, CRYPTO_CONFIG.PBKDF2_ITERATIONS),
    rawDek
  );
  saveVaultEnvelope(store.vault);
  clearLockout();
  notify('Password reset. Unlock with the new password.');
}

export async function changePasswordFlow(): Promise<void> {
  if (!store.vault || !store.user || !store.dekRaw) return;
  const result = await askModal('Change password', [
    'Current password',
    `New password (min ${CRYPTO_CONFIG.MIN_PASSWORD_LENGTH})`,
    'Repeat new password',
  ]);
  if (!Array.isArray(result)) return;

  const owner = store.vault.owners.find((o) => o.id === store.user?.id);
  if (!owner) return;

  try {
    await openBytes(await deriveAesKey(result[0], owner.salt, owner.it), owner.wrap);
  } catch {
    notify('Current password is incorrect.', true);
    return;
  }

  if (
    result[1].length < CRYPTO_CONFIG.MIN_PASSWORD_LENGTH ||
    result[1] !== result[2]
  ) {
    notify(
      `New passwords must match and be ${CRYPTO_CONFIG.MIN_PASSWORD_LENGTH}+ characters.`,
      true
    );
    return;
  }

  owner.salt = randomSalt();
  owner.it = CRYPTO_CONFIG.PBKDF2_ITERATIONS;
  owner.wrap = await sealBytes(
    await deriveAesKey(result[1], owner.salt, CRYPTO_CONFIG.PBKDF2_ITERATIONS),
    store.dekRaw
  );
  commitMutation(() => {
    if (store.user) {
      appendAudit(store.state, store.user.id, 'password', store.user.id, null, null, 'Password changed');
    }
  });
  notify('Password changed.');
}

export async function rotateRecoveryKeyFlow(): Promise<void> {
  if (!store.vault || !store.user || !store.dekRaw) return;
  const result = await askModal('Create recovery key', ['Your password'], {
    ok: 'Continue',
    note: 'A new key replaces any earlier one.',
  });
  if (!Array.isArray(result)) return;

  const owner = store.vault.owners.find((o) => o.id === store.user?.id);
  if (!owner) return;

  try {
    await openBytes(await deriveAesKey(result[0], owner.salt, owner.it), owner.wrap);
  } catch {
    notify('Password is incorrect.', true);
    return;
  }

  const { code, rec } = await createRecoveryRecord(store.dekRaw);
  store.vault.rec = rec;
  commitMutation(() => {
    if (store.user) {
      appendAudit(
        store.state,
        store.user.id,
        'recovery',
        store.user.id,
        null,
        null,
        'Recovery key created'
      );
    }
  });
  triggerRender();
  showRecoveryDialog(code);
}

export async function addUserFlow(): Promise<void> {
  if (!store.vault || !store.user || !store.dekRaw) return;
  if (store.vault.owners.length >= CRYPTO_CONFIG.MAX_USERS) {
    notify(`Maximum of ${CRYPTO_CONFIG.MAX_USERS} users.`, true);
    return;
  }

  const result = await askModal(
    'Add a user',
    [
      'Your password',
      ['New user’s name', 'text'],
      `New user’s password (min ${CRYPTO_CONFIG.MIN_PASSWORD_LENGTH})`,
      'Repeat password',
    ],
    {
      ok: 'Add user',
      note: 'The new user can see and record all of the business data.',
    }
  );
  if (!Array.isArray(result)) return;

  const me = store.vault.owners.find((o) => o.id === store.user?.id);
  if (!me) return;

  try {
    await openBytes(await deriveAesKey(result[0], me.salt, me.it), me.wrap);
  } catch {
    notify('Your password is incorrect.', true);
    return;
  }

  const name = result[1].trim().slice(0, 40);
  if (
    !name ||
    store.vault.owners.some((o) => o.name.toLowerCase() === name.toLowerCase())
  ) {
    notify('Enter a unique name.', true);
    return;
  }

  if (
    result[2].length < CRYPTO_CONFIG.MIN_PASSWORD_LENGTH ||
    result[2] !== result[3]
  ) {
    notify(
      `Passwords must match and be ${CRYPTO_CONFIG.MIN_PASSWORD_LENGTH}+ characters.`,
      true
    );
    return;
  }

  const nextNum = Math.max(...store.vault.owners.map((o) => Number(o.id.slice(1)))) + 1;
  const newId = `O${nextNum}`;
  const salt = randomSalt();
  const wrap = await sealBytes(
    await deriveAesKey(result[2], salt, CRYPTO_CONFIG.PBKDF2_ITERATIONS),
    store.dekRaw
  );

  commitMutation(() => {
    store.vault?.owners.push({
      id: newId,
      name,
      salt,
      it: CRYPTO_CONFIG.PBKDF2_ITERATIONS,
      wrap,
    });
    store.state.owners.push({ id: newId, name });
    if (store.user) {
      appendAudit(store.state, store.user.id, 'user', newId, null, { name }, 'User added');
    }
  });

  notify(`${name} added. They can now sign in.`);
  triggerRender();
}
