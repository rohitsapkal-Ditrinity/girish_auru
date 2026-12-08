import { CRYPTO_CONFIG } from '@/config/constants';
import { sealAuditChain } from '@/core/crypto/hashChain';
import {
  decodeUtf8,
  deriveAesKey,
  encodeUtf8,
  fromBase64,
  importRawAesKey,
  openBytes,
  randomSalt,
  sealBytes,
  toBase64,
} from '@/core/crypto/webCrypto';
import { saveVaultEnvelope } from '@/core/storage/vaultStorage';
import { generateUuid } from '@/core/utils/format';
import { appendAudit, createBlankState } from '@/domain/ledger';
import type { LedgerState } from '@/domain/types';
import { loginWithOwner } from '@/services/authService';
import {
  createOrRotateInviteCode,
  getCloudStatus,
  joinTenantByInviteCode,
  pullVaultFromSupabase,
  syncLedgerToSupabase,
} from '@/services/supabase/supabaseSyncService';
import { cloudSignInOrUp } from '@/services/simpleAuth';
import { notify, store } from '@/state/store';

const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
const HASH_PREFIX = '#join=';

function toB64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64Url(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  return fromBase64(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
}

export interface PendingInvite {
  code: string;
  key: string;
}

/** Reads `#join=CODE.KEY` from the address bar. The part after # never reaches any server. */
export function getPendingInvite(): PendingInvite | null {
  const hash = window.location.hash;
  if (!hash.startsWith(HASH_PREFIX)) return null;
  const body = hash.slice(HASH_PREFIX.length);
  const dot = body.lastIndexOf('.');
  if (dot < 1 || dot === body.length - 1) return null;
  return { code: decodeURIComponent(body.slice(0, dot)), key: body.slice(dot + 1) };
}

export function clearPendingInvite(): void {
  history.replaceState(null, '', window.location.href.split('#')[0]);
}

/** Owner side: creates a one-time link the partner opens to pick his own name and passwords. */
export async function createInviteLink(): Promise<string | null> {
  const { vault, dek, dekRaw, user } = store;
  if (!vault || !dek || !dekRaw || !user) return null;

  const cloud = getCloudStatus();
  if (!cloud.email) {
    notify('Please sign in with your email first.', true);
    return null;
  }
  if (cloud.myRole && cloud.myRole !== 'owner') {
    notify('Only the workspace owner can invite a partner.', true);
    return null;
  }
  if (vault.owners.length >= CRYPTO_CONFIG.MAX_USERS) {
    notify(`Maximum of ${CRYPTO_CONFIG.MAX_USERS} users.`, true);
    return null;
  }

  // Make sure the workspace exists in the cloud before a partner tries to join it.
  const first = await syncLedgerToSupabase(vault, store.state, dek);
  if (!first.ok) {
    notify('Could not sync with the cloud. Check your connection and try again.', true);
    return null;
  }
  if (first.mergedState) store.state = first.mergedState;

  const code = await createOrRotateInviteCode();
  if (!code) {
    notify('Could not create the invite. Please try again.', true);
    return null;
  }

  const oneTimeKey = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
  const inviteId = generateUuid().slice(0, 8);
  const wrap = await sealBytes(await importRawAesKey(oneTimeKey), dekRaw);
  vault.invites = [
    ...(vault.invites ?? []).filter((i) => i.exp > Date.now()),
    { id: inviteId, exp: Date.now() + INVITE_TTL_MS, wrap },
  ];
  saveVaultEnvelope(vault);

  const pushed = await syncLedgerToSupabase(vault, store.state, dek);
  if (!pushed.ok || !vault.invites.some((i) => i.id === inviteId)) {
    notify('Could not publish the invite. Please try again.', true);
    return null;
  }
  if (pushed.mergedState) store.state = pushed.mergedState;

  const base = window.location.href.split('#')[0];
  return `${base}${HASH_PREFIX}${encodeURIComponent(code)}.${toB64Url(oneTimeKey)}`;
}

export interface AcceptInviteInput {
  email: string;
  password: string;
  name: string;
}

/** Partner side: joins with the link, creates his own user + password, and signs in. Returns an error message or null. */
export async function acceptInvite(
  invite: PendingInvite,
  input: AcceptInviteInput
): Promise<string | null> {
  const email = input.email.trim();
  const name = input.name.trim().slice(0, 40);
  const min = CRYPTO_CONFIG.MIN_PASSWORD_LENGTH;
  if (!email || !name) return 'Enter your email and your name.';
  if (input.password.length < min) {
    return `Password must be at least ${min} characters.`;
  }

  let oneTimeKey: CryptoKey;
  try {
    oneTimeKey = await importRawAesKey(fromB64Url(invite.key));
  } catch {
    return 'This invite link is damaged. Ask for a new one.';
  }

  const signErr = await cloudSignInOrUp(email, input.password);
  if (signErr) return signErr;

  const joined = await joinTenantByInviteCode(invite.code);
  // If an earlier attempt already used the code (e.g. a typo in the form), we are a member
  // already and can still read the vault, so let the person retry with the same link.
  const vault = joined.vault ?? (await pullVaultFromSupabase());
  if (!vault) return joined.error ?? 'This invite is invalid or expired.';

  let rawDek: Uint8Array<ArrayBuffer> | null = null;
  let usedId = '';
  for (const inv of vault.invites ?? []) {
    if (inv.exp <= Date.now()) continue;
    try {
      rawDek = await openBytes(oneTimeKey, inv.wrap);
      usedId = inv.id;
      break;
    } catch {
      /* not this invite */
    }
  }
  if (!rawDek || !vault.data) return 'This invite is invalid or has expired. Ask for a new one.';

  if (vault.owners.some((o) => o.name.toLowerCase() === name.toLowerCase())) {
    return 'That name is already used in this ledger. Choose another.';
  }

  const dek = await importRawAesKey(rawDek);
  const parsed = JSON.parse(decodeUtf8(await openBytes(dek, vault.data))) as Partial<LedgerState>;
  const state: LedgerState = Object.assign(createBlankState(), parsed);

  const nextNum = Math.max(0, ...vault.owners.map((o) => Number(o.id.slice(1)) || 0)) + 1;
  const ownerId = `O${nextNum}`;
  const salt = randomSalt();
  vault.owners.push({
    id: ownerId,
    name,
    salt,
    it: CRYPTO_CONFIG.PBKDF2_ITERATIONS,
    wrap: await sealBytes(
      await deriveAesKey(input.password, salt, CRYPTO_CONFIG.PBKDF2_ITERATIONS),
      rawDek
    ),
  });
  vault.invites = (vault.invites ?? []).filter((i) => i.id !== usedId);
  vault.usedInvites = [...(vault.usedInvites ?? []), usedId];

  state.owners.push({ id: ownerId, name });
  appendAudit(state, ownerId, 'user', ownerId, null, { name }, 'User joined via invite link');
  await sealAuditChain(state.audit);
  vault.data = await sealBytes(dek, encodeUtf8(JSON.stringify(state)));
  saveVaultEnvelope(vault);

  const res = await syncLedgerToSupabase(vault, state, dek);
  if (!res.ok) return 'Could not save your account to the cloud. Check your connection and try again.';

  store.vault = vault;
  store.state = res.mergedState ?? state;
  clearPendingInvite();
  await loginWithOwner(ownerId, input.password);
  return null;
}
