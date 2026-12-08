# Restaurant Ledger

Encrypted, multi-owner financial ledger for restaurant operations — architected as a modular TypeScript + Vite web application with Supabase PostgreSQL cloud sync and a standalone `dist/index.html` build.

## Architecture

```text
src/
├── config/          # App constants, limits, categories, payment methods, env config
├── core/
│   ├── crypto/      # AES-256-GCM, PBKDF2-SHA-256 (600k), SHA-256 audit hash chain
│   ├── storage/     # Serialized encrypted localStorage persistence & lockouts
│   └── utils/       # INR paise formatting/parsing, local date utilities, escaping
├── domain/          # Pure accounting & double-entry journal business rules
├── state/           # Session store & atomic snapshot rollback mutations
├── services/
│   ├── supabase/    # Supabase client & PostgreSQL/vault sync service
│   └── ...          # Auth flows, CSV/encrypted backup exports, auto-lock watchers
├── ui/              # Shell, toast, modal dialogs, icons, DOM helpers
├── features/        # Feature-sliced views (auth, dashboard, activity, entry, accounts, reports, audit, settings)
└── styles/          # Design tokens, base typography, responsive layout, components
supabase/
└── schema.sql       # Encrypted snapshot table, read-only RLS, role-checked write functions, invite/rate-limit/event tables
tests/               # Vitest unit suites for cryptography, ledger math, and invariants
```

## Supabase Setup

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** in your Supabase Dashboard and run [`supabase/schema.sql`](./supabase/schema.sql).
3. Copy `.env.example` to `.env` and fill in your credentials from **Project Settings → API**:
   ```env
   VITE_SUPABASE_URL=https://your-project-ref.supabase.co
   VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
   ```
4. Rebuild (`npm run build`) or run `npm run dev`. Then sign in under **Settings → Supabase Cloud Database** (or **Restore existing ledger from Supabase** on a new device).

## Simple sign-in (2 owners)

- **First owner:** open the app → *Create the ledger* → restaurant, name, email, one password. The account, the encrypted ledger and cloud sync are set up in one step.
- **Partner:** the owner taps *Settings → Invite partner with a link* and sends the link. The partner enters name, email and one password. No vault setup.
- **Any device later:** *Sign in* with email + password; the ledger downloads automatically.
- While both are signed in, each device checks for the other's entries every 10 seconds.
- In Supabase → Authentication → Providers → Email, turn **Confirm email** off so new accounts can sign in immediately.

## Scripts

- `npm run dev` — Start local Vite development server (`index.html`)
- `npm run typecheck` — Run strict TypeScript compiler checks
- `npm test` — Execute Vitest unit tests
- `npm run build` — Typecheck and emit standalone working `dist/index.html`
- `npm run preview` — Preview `dist/index.html` locally

## Security model (v3)

- Only the **encrypted** vault snapshot is uploaded to Supabase. Transactions, accounts and the audit trail never leave the device in plain text.
- Cloud roles are enforced by the database: `owner` (manage), `partner` (read + write), `accountant` (read only).
- Invite codes are random (64-bit), generated server-side, stored hashed, valid 24 hours, single use, with wrong guesses limited to 5 per 15 minutes.
- Snapshot saves are atomic (`push_vault_snapshot`), so two partners cannot silently overwrite each other.
- Owners can remove members; any user can delete their cloud workspace/account from Settings.
- `npm run build` adds a strict Content-Security-Policy to `dist/index.html`. `public/_headers` carries the remaining HTTP headers (Netlify/Cloudflare Pages format; copy to your host if different).
- Never upload `.env`, `node_modules` or `.claude`. Only `dist/` is served.
- Run `npm run audit:deps` before each release.

### Upgrading an existing Supabase project
Run the new `supabase/schema.sql` once in the SQL Editor. It removes the old plain-text tables (the encrypted snapshot is the source of truth) and old weak invite codes.
