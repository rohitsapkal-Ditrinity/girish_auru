export type TransactionType =
  | 'income'
  | 'expense'
  | 'invest'
  | 'withdraw'
  | 'loanin'
  | 'loanrepay'
  | 'interest'
  | 'transfer'
  | 'refund'
  | 'reimb'
  | 'supplier'
  | 'adjust'
  | 'reversal';

export interface TransactionTypeMeta {
  l: string;
  s?: 1;
  d?: 1;
  o?: 1;
  c?: 'i' | 'e';
  pers?: 1;
}

export interface SealedPayload {
  iv: string;
  ct: string;
}

export interface VaultOwnerRecord {
  id: string;
  name: string;
  salt: string;
  it: number;
  wrap: SealedPayload;
}

export interface VaultRecoveryRecord {
  salt: string;
  it: number;
  wrap: SealedPayload;
}

/** A pending partner invite: the vault key wrapped with a one-time key that lives only in the invite link. */
export interface VaultInviteRecord {
  id: string;
  exp: number;
  wrap: SealedPayload;
}

export interface VaultEnvelope {
  v: 2;
  owners: VaultOwnerRecord[];
  invites?: VaultInviteRecord[];
  /** Ids of invites already accepted (tombstones so a stale device cannot resurrect them). */
  usedInvites?: string[];
  rec?: VaultRecoveryRecord;
  data: SealedPayload | null;
}

export interface OwnerProfile {
  id: string;
  name: string;
}

export interface Account {
  id: string;
  name: string;
  type: string;
  open: number;
  status: 'active' | 'closed';
  created: string;
}

export interface SplitAmounts {
  c: number;
  u: number;
}

export type LedgerPosting = [accountId: string, deltaPaise: number];

export interface Transaction {
  id: string;
  type: TransactionType;
  amt: number;
  date: string;
  desc: string;
  cat: string;
  vendor: string;
  method: string;
  src: string;
  dst: string;
  by: string;
  own: string;
  pers: string;
  ts: string;
  upd: string;
  ref: string;
  notes: string;
  rcp: string;
  status: 'posted' | 'reversed';
  split: SplitAmounts | null;
  splitacc: string;
  led: LedgerPosting[];
  rev?: string;
}

export interface AuditEntry {
  ts: string;
  by: string;
  a: string;
  id: string;
  prev: Record<string, unknown> | null;
  next: Record<string, unknown> | null;
  why: string;
  h?: string;
}

export interface ReconciliationEntry {
  ts: string;
  acc: string;
  sys: number;
  act: number;
  diff: number;
  by: string;
  notes: string;
}

export interface LastUsedDefaults {
  src?: string;
  dst?: string;
  cat?: string;
  method?: string;
  splitacc?: string;
}

export interface LedgerState {
  owners: OwnerProfile[];
  accounts: Account[];
  tx: Transaction[];
  audit: AuditEntry[];
  budgets: Record<string, number>;
  cats: string[];
  recon: ReconciliationEntry[];
  seq: number;
  aid: number;
  idem: Record<string, string>;
  last?: Partial<Record<TransactionType, LastUsedDefaults>>;
}

export interface TransactionDraft {
  key: string;
  type: TransactionType;
  amount?: string;
  cashAmt?: string;
  upiAmt?: string;
  splitacc?: string;
  date: string;
  src?: string;
  dst?: string;
  own?: string;
  cat?: string;
  vendor?: string;
  method?: string;
  desc?: string;
  ref?: string;
  notes?: string;
  rcp?: string;
}

export type JournalLine = [side: 'Dr' | 'Cr', accountName: string, amountPaise: number];

export type IntegrityCheckResult = [passed: boolean, message: string];

export type RouteView =
  | 'home'
  | 'list'
  | 'add'
  | 'accounts'
  | 'reports'
  | 'audit'
  | 'more';

export interface TenantInfo {
  id: string;
  name: string;
  role?: 'owner' | 'partner' | 'accountant';
  inviteCode?: string | null;
  revision?: number;
}

export interface TenantMember {
  userId: string;
  email: string;
  role: 'owner' | 'partner' | 'accountant';
  joinedAt: string;
}
