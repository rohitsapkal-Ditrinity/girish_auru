import {
  flushVaultSaveQueue,
  getRawVaultJson,
  saveVaultEnvelope,
} from '@/core/storage/vaultStorage';
import { today } from '@/core/utils/date';
import { formatAuditRecord } from '@/domain/journal';
import { getAccountName, getOwnerName } from '@/domain/ledger';
import type { VaultEnvelope } from '@/domain/types';
import { notify, store } from '@/state/store';

function csvCell(value: unknown): string {
  const safe = String(value ?? '')
    .replace(/"/g, '""')
    .replace(/^([=+\-@])/, "'$1");
  return `"${safe}"`;
}

function downloadBlob(content: string, filename: string, mimeType: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: mimeType }));
  link.download = filename;
  link.click();
}

export function exportTransactionsCsv(from: string, to: string): void {
  if (!window.confirm('CSV exports are not encrypted. Store the file safely. Continue?')) {
    return;
  }

  const rows: unknown[][] = [
    [
      'ID',
      'Date',
      'Type',
      'Amount',
      'Category',
      'Vendor',
      'Description',
      'Source',
      'Destination',
      'Recorded by',
      'Status',
      'Reference',
      'Method',
      'Cash part',
      'UPI part',
    ],
  ];

  store.state.tx
    .filter((t) => t.date >= from && t.date <= to)
    .forEach((t) =>
      rows.push([
        t.id,
        t.date,
        t.type,
        (t.amt / 100).toFixed(2),
        t.cat,
        t.vendor,
        t.desc,
        getAccountName(store.state, t.src),
        getAccountName(store.state, t.dst),
        getOwnerName(store.state, t.by),
        t.status,
        t.ref,
        t.method || '',
        t.split ? (t.split.c / 100).toFixed(2) : '',
        t.split ? (t.split.u / 100).toFixed(2) : '',
      ])
    );

  const csvContent = rows.map((row) => row.map(csvCell).join(',')).join('\n');
  downloadBlob(csvContent, `ledger-${from}_${to}.csv`, 'text/csv');
}

export function exportAuditCsv(): void {
  if (!window.confirm('CSV exports are not encrypted. Store the file safely. Continue?')) {
    return;
  }

  const rows: unknown[][] = [
    ['Seq', 'Timestamp', 'User', 'Action', 'Reference', 'Summary', 'Reason', 'Seal'],
  ];

  store.state.audit.forEach((entry, index) => {
    const human = formatAuditRecord(store.state, entry);
    rows.push([
      index + 1,
      entry.ts,
      getOwnerName(store.state, entry.by),
      entry.a,
      entry.id,
      human.t,
      entry.why || '',
      entry.h || '',
    ]);
  });

  const csvContent = rows.map((row) => row.map(csvCell).join(',')).join('\n');
  downloadBlob(csvContent, `audit-trail-${today()}.csv`, 'text/csv');
}

export async function downloadEncryptedBackup(): Promise<void> {
  await flushVaultSaveQueue();
  downloadBlob(
    getRawVaultJson(),
    `ledger-encrypted-backup-${today()}.json`,
    'application/json'
  );
}

export function restoreEncryptedBackup(file: File): void {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const raw = String(reader.result ?? '');
      if (raw.length > 6_000_000) throw new Error('Backup too large');
      const parsed = JSON.parse(raw) as Partial<VaultEnvelope>;
      const isSealed = (x: unknown): boolean =>
        typeof x === 'object' &&
        x !== null &&
        typeof (x as { iv?: unknown }).iv === 'string' &&
        typeof (x as { ct?: unknown }).ct === 'string';
      if (
        parsed.v !== 2 ||
        !Array.isArray(parsed.owners) ||
        parsed.owners.length < 1 ||
        parsed.owners.length > 10 ||
        !parsed.owners.every(
          (o) =>
            typeof o?.id === 'string' &&
            /^O\d{1,3}$/.test(o.id) &&
            typeof o.name === 'string' &&
            o.name.length <= 40 &&
            typeof o.salt === 'string' &&
            typeof o.it === 'number' &&
            o.it >= 100_000 &&
            o.it <= 5_000_000 &&
            isSealed(o.wrap)
        ) ||
        !isSealed(parsed.data)
      ) {
        throw new Error('Invalid backup structure');
      }
      if (
        !window.confirm(
          'Replace ALL data on this device with this backup? This cannot be undone.'
        )
      ) {
        return;
      }
      saveVaultEnvelope(parsed as VaultEnvelope);
      window.location.reload();
    } catch {
      notify('Not a valid encrypted backup file.', true);
    }
  };
  reader.readAsText(file);
}
