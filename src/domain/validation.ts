const RECEIPT_DATA_URL_RE =
  /^data:(image\/(jpeg|png)|application\/pdf);base64,[A-Za-z0-9+/=]+$/;

export function isValidReceiptDataUrl(dataUrl: string | undefined): boolean {
  return RECEIPT_DATA_URL_RE.test(dataUrl ?? '');
}

/** Sniffs magic bytes of an ArrayBuffer to determine accepted receipt MIME type. */
export function detectReceiptMime(buffer: ArrayBuffer): 'image/jpeg' | 'image/png' | 'application/pdf' | '' {
  const header = [...new Uint8Array(buffer.slice(0, 4))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  if (header.startsWith('ffd8ff')) return 'image/jpeg';
  if (header === '89504e47') return 'image/png';
  if (header === '25504446') return 'application/pdf';
  return '';
}

export function isValidIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d\d-\d\d$/.test(dateStr)) return false;
  if (Number.isNaN(Date.parse(dateStr))) return false;
  const maxDate = new Date(Date.now() + 864e5 * 366).toISOString().slice(0, 10);
  return dateStr >= '2000-01-01' && dateStr <= maxDate;
}
