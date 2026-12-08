import { countBrokenAuditLinks } from '@/core/crypto/hashChain';
import { getRawAccountBalance, sumBy } from './ledger';
import type { IntegrityCheckResult, LedgerState } from './types';

/** Runs all cryptographic and double-entry accounting invariants against the current ledger. */
export async function verifyLedgerIntegrity(
  state: LedgerState
): Promise<IntegrityCheckResult[]> {
  const results: IntegrityCheckResult[] = [];
  const check = (passed: boolean, message: string) => results.push([passed, message]);

  const brokenLinks = await countBrokenAuditLinks(state.audit);
  check(
    brokenLinks === 0,
    brokenLinks
      ? `${brokenLinks} broken or unsealed audit link(s)`
      : `Audit chain intact (${state.audit.length} entries)`
  );

  const ids = state.tx.map((t) => t.id);
  check(ids.length === new Set(ids).size, 'Transaction IDs are unique');

  check(
    state.tx.every((t) => t.type !== 'transfer' || sumBy(t.led, (l) => l[1]) === 0),
    'Every transfer nets to zero'
  );

  check(
    state.tx.every(
      (t) =>
        t.type !== 'reversal' ||
        state.tx.find((orig) => orig.id === t.rev)?.status === 'reversed'
    ),
    'Every reversal links to a reversed entry'
  );

  check(
    state.tx.every((t) =>
      t.led.every((line) => state.accounts.some((acc) => acc.id === line[0]))
    ),
    'No ledger line points to a missing account'
  );

  const rawTotal = sumBy(state.accounts, (a) => getRawAccountBalance(a, state.tx));
  const openingsPlusLedger =
    sumBy(state.accounts, (a) => a.open) +
    sumBy(state.tx, (t) => sumBy(t.led, (l) => l[1]));
  check(rawTotal === openingsPlusLedger, 'Account balances equal openings plus ledger');

  check(
    state.tx.every((t) => !t.split || t.split.c + t.split.u === t.amt),
    'Split payments add up to their total'
  );

  return results;
}
