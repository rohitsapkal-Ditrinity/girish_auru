// Adds a strict Content-Security-Policy to dist/index.html after the build.
// Inline <script>/<style> blocks are allowed by SHA-256 hash only, so injected scripts cannot run.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../dist/index.html', import.meta.url);
let html = readFileSync(file, 'utf8');

const hashes = (tag) =>
  [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'g'))]
    .map((m) => m[1])
    .filter((body) => body.trim().length > 0)
    .map((body) => `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);

const csp = [
  "default-src 'none'",
  `script-src ${hashes('script').join(' ') || "'none'"}`,
  `style-src ${hashes('style').join(' ') || "'none'"}`,
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' data: blob:",
  'connect-src https://*.supabase.co wss://*.supabase.co',
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "worker-src 'none'",
  "frame-src 'none'",
].join('; ');

html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/g, '');
html = html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
writeFileSync(file, html);
console.log('CSP added to dist/index.html');
