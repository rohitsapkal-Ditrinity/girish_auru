export function localDateDaysAgo(daysAgo: number): string {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
}

export function today(): string {
  return localDateDaysAgo(0);
}

export function monthKey(isoDate: string): string {
  return isoDate.slice(0, 7);
}

export function localDateFromTimestamp(ts: string): string {
  const d = new Date(ts);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
}
