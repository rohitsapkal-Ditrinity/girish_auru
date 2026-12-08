import { CRYPTO_CONFIG } from '@/config/constants';
import { isSupabaseConfigured } from '@/config/env';
import { deriveAesKey, encodeUtf8, openBytes } from '@/core/crypto/webCrypto';
import { createBlankState } from '@/domain/ledger';
import { loginWithOwner, setupVault } from '@/services/authService';
import {
  getCloudStatus,
  pullVaultFromSupabase,
  refreshCloudSession,
  signInSupabase,
  signUpSupabase,
  syncLedgerToSupabase,
} from '@/services/supabase/supabaseSyncService';
import { getSupabaseClient } from '@/services/supabase/supabaseClient';
import { store } from '@/state/store';

/**
 * One password for everything. The cloud never sees the real password: Supabase gets a
 * derived value, while the real password only unlocks the encrypted books on the device.
 */
export async function cloudPasswordFor(email: string, password: string): Promise<string> {
  const base = await crypto.subtle.importKey('raw', encodeUtf8(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: encodeUtf8(`rfm-auth-v1:${email.trim().toLowerCase()}`),
      iterations: 200_000,
      hash: 'SHA-256',
    },
    base,
    256
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Signs in to the cloud. Falls back to the plain password for accounts made by older versions. */
export async function cloudSignIn(email: string, password: string): Promise<string | null> {
  const derived = await cloudPasswordFor(email, password);
  const err = await signInSupabase(email.trim(), derived);
  if (!err) return null;
  if (password.length >= CRYPTO_CONFIG.MIN_PASSWORD_LENGTH) {
    const legacy = await signInSupabase(email.trim(), password);
    if (!legacy) return null;
  }
  return 'Wrong email or password.';
}

/** Signs in, or creates the cloud account if this email is new. */
export async function cloudSignInOrUp(email: string, password: string): Promise<string | null> {
  if ((await cloudSignIn(email, password)) === null) return null;
  const signUpErr = await signUpSupabase(email.trim(), await cloudPasswordFor(email, password));
  if (signUpErr) return signUpErr;
  const err = await signInSupabase(email.trim(), await cloudPasswordFor(email, password));
  return err
    ? 'Account created. Open the confirmation email we sent you, then sign in.'
    : null;
}

async function findOwnerForPassword(password: string): Promise<string | null> {
  for (const o of store.vault?.owners ?? []) {
    try {
      await openBytes(await deriveAesKey(password, o.salt, o.it), o.wrap);
      return o.id;
    } catch {
      /* try the next owner */
    }
  }
  return null;
}

/** Sign in with email + password, fetch the shared ledger from the cloud if needed, and open it. */
export async function signInAndOpenLedger(email: string, password: string): Promise<string | null> {
  if (!email.trim() || !password) return 'Enter your email and password.';
  const err = await cloudSignIn(email, password);
  if (err) return err;

  const adopt = (vault: NonNullable<typeof store.vault>) => {
    store.vault = vault;
    store.state = createBlankState(vault.owners);
  };

  if (!store.vault) {
    const cloudVault = await pullVaultFromSupabase();
    if (!cloudVault) {
      return 'No ledger found for this account yet. Ask the owner for an invite link, or create a new ledger.';
    }
    adopt(cloudVault);
  }

  let ownerId = await findOwnerForPassword(password);
  if (!ownerId) {
    // The copy on this device may be old or from another ledger: try the cloud copy once.
    const cloudVault = await pullVaultFromSupabase();
    if (cloudVault) {
      adopt(cloudVault);
      ownerId = await findOwnerForPassword(password);
    }
  }
  if (!ownerId) return 'This password does not match any user in the ledger.';

  await loginWithOwner(ownerId, password);
  return null;
}

/** First owner: creates the account, the encrypted ledger, signs in and syncs, all in one step. */
export async function createLedgerSimple(input: {
  restaurant: string;
  name: string;
  email: string;
  password: string;
}): Promise<string | null> {
  const { restaurant, name, email, password } = input;
  if (!name.trim()) return 'Enter your name.';
  if (password.length < CRYPTO_CONFIG.MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${CRYPTO_CONFIG.MIN_PASSWORD_LENGTH} characters.`;
  }

  const useCloud = isSupabaseConfigured();
  if (useCloud) {
    if (!email.trim()) return 'Enter your email.';
    const err = await cloudSignInOrUp(email, password);
    if (err) return err;
  }

  await setupVault([name], [password], restaurant);
  if (!store.vault) return 'Could not create the ledger.';
  await loginWithOwner('O1', password);

  if (useCloud && store.vault && store.dek) {
    const res = await syncLedgerToSupabase(store.vault, store.state, store.dek);
    if (!res.ok) return `Ledger created on this device, but cloud sync failed: ${getCloudStatus().errorMessage ?? 'try again from Settings'}`;
  }
  return null;
}

/**
 * Keeps the device signed in to the cloud. The browser keeps the session by itself; if it was
 * lost (expired, cleared), unlocking with the password signs in again using the remembered email.
 */
export async function ensureCloudSession(password: string): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;
  const { data } = await sb.auth.getSession();
  if (!data.session) {
    const email = localStorage.getItem('rfm_cloud_email');
    if (email) await cloudSignIn(email, password);
  }
  await refreshCloudSession();
}
