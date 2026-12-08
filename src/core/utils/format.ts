const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/** Formats integer paise into Indian Rupee display string. */
export function formatINR(paise: number): string {
  const prefix = paise < 0 ? '-' : '';
  const rupees = (Math.abs(paise) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${prefix}₹${rupees}`;
}

/** Parses a decimal rupee string (up to 2 decimal places) into integer paise. Returns 0 when invalid. */
export function parseINRToPaise(value: string): number {
  const trimmed = String(value).trim();
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(trimmed)) return 0;
  const [whole, frac = ''] = trimmed.split('.');
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}

export function generateUuid(): string {
  return crypto.randomUUID();
}
