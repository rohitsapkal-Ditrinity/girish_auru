export function renderIcon(paths: string): string {
  return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
}

export const LOCK_ICON = renderIcon(
  '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'
);

export const NAV_ITEMS: ReadonlyArray<[id: string, label: string, icon: string]> = [
  ['home', 'Home', renderIcon('<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>')],
  ['list', 'Activity', renderIcon('<path d="M4 6h16M4 12h16M4 18h10"/>')],
  ['add', 'Add', renderIcon('<path d="M12 5v14M5 12h14"/>')],
  ['reports', 'Reports', renderIcon('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>')],
  ['more', 'More', renderIcon('<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>')],
];

export const DESKTOP_NAV_ITEMS: ReadonlyArray<[id: string, label: string]> = [
  ['home', 'Dashboard'],
  ['list', 'Activity'],
  ['add', 'Add entry'],
  ['accounts', 'Accounts'],
  ['reports', 'Reports'],
  ['audit', 'Audit'],
  ['more', 'Settings'],
];

export const GATE_BRAND_HTML = `
  <section class="gb">
    <svg width="58" height="58" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="26" fill="none" stroke="#B99555" stroke-width="1.5"/>
      <circle cx="28" cy="28" r="20" fill="none" stroke="#B99555" stroke-opacity=".5"/>
      <text x="28" y="37" text-anchor="middle" font-family="DM Serif Display,Georgia,serif" font-size="26" fill="#fff">R</text>
    </svg>
    <h1>Restaurant Ledger</h1>
    <p>Private books for your restaurant</p>
    <ul>
      <li>Encrypted on this device</li>
      <li>Tamper-evident audit trail</li>
      <li>Auto-locks when idle</li>
    </ul>
  </section>
`;
