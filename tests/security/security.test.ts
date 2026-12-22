import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import nextConfig from '../../next.config';

const root = join(__dirname, '../..');
const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
const textFiles = tracked.filter((f) => /\.(ts|tsx|js|cjs|mjs|json|md|sql|css|yml|yaml|example|txt)$/.test(f) && !f.includes('package-lock'));
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

describe('secrets', () => {
  it('no secret value is committed: no Supabase secret/access tokens, private keys, or service-role JWTs in any tracked file', () => {
    const rules: [string, RegExp][] = [['Supabase secret key', /sb_secret_[A-Za-z0-9_-]{8,}/], ['Supabase access token', /\bsbp_[a-f0-9]{20,}/], ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/], ['JWT', /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/], ['Vercel token', /\bvcp_[A-Za-z0-9]{20,}/]];
    const hits: string[] = []; for (const f of textFiles) { let s: string; try { s = readFileSync(join(root, f), 'utf8'); } catch { continue; } for (const [name, re] of rules) if (re.test(s)) hits.push(`${f}: ${name}`); }
    expect(hits).toEqual([]);
  });
  it('no environment file with values is tracked; .env.example lists variable NAMES only', () => {
    expect(tracked.filter((f) => /(^|\/)\.env(\..*)?$/.test(f) && !f.endsWith('.env.example'))).toEqual([]);
    const ex = readFileSync(join(root, '.env.example'), 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#'));
    for (const l of ex) { const v = l.slice(l.indexOf('=') + 1).trim(); expect(v === '' || /^https?:\/\/(your|example|<)/.test(v) || /^<.*>$/.test(v) || /^your[-_ ]/i.test(v), `${l.split('=')[0]} must be empty or a placeholder`).toBe(true); }
  });
  it('the service-role key is only ever read from the environment on the server, never referenced by client modules', () => {
    const offenders: string[] = []; for (const p of walk(join(root, 'src'))) { if (!/\.(ts|tsx)$/.test(p)) continue; const s = readFileSync(p, 'utf8'); const client = /^\s*['"]use client['"]/.test(s); if (client && /SERVICE_ROLE|@\/server\/|lib\/supabase\/admin/.test(s)) offenders.push(p.replace(root + '/', '')); if (/NEXT_PUBLIC_[A-Z_]*(SERVICE|SECRET)/.test(s)) offenders.push(`${p}: secret exposed through NEXT_PUBLIC_`); }
    expect(offenders).toEqual([]);
  });
});

describe('API routes', () => {
  const routes = walk(join(root, 'src/app/api')).filter((p) => p.endsWith('route.ts'));
  it('every API route starts with authorizeApi (verified session + role allow-list)', () => { expect(routes.length).toBeGreaterThan(8); expect(routes.filter((p) => !readFileSync(p, 'utf8').includes('authorizeApi(')).map((p) => p.replace(root + '/', ''))).toEqual([]); });
  it('every state-changing handler (POST/PUT/PATCH/DELETE) requires the same-origin check', () => {
    const bad: string[] = []; for (const p of routes) { const s = readFileSync(p, 'utf8'); if (/export async function (POST|PUT|PATCH|DELETE)\b/.test(s) && !/mutating:\s*true/.test(s)) bad.push(p.replace(root + '/', '')); } expect(bad).toEqual([]);
  });
  it('no route echoes raw database errors to the caller', () => { const bad = routes.filter((p) => /\.message\b[^;]*NextResponse\.json|NextResponse\.json\([^)]*error\.message/.test(readFileSync(p, 'utf8'))).map((p) => p.replace(root + '/', '')); expect(bad).toEqual([]); });
});

describe('browser hardening', () => {
  it('every response carries CSP (no framing, no objects, connections only to self and the Supabase project), nosniff, DENY framing, referrer and HSTS policy', async () => {
    const rules = await nextConfig.headers!(); const h = Object.fromEntries(rules[0].headers.map((x) => [x.key, x.value]));
    expect(rules[0].source).toBe('/(.*)'); expect(h['Content-Security-Policy']).toMatch(/frame-ancestors 'none'/); expect(h['Content-Security-Policy']).toMatch(/object-src 'none'/); expect(h['Content-Security-Policy']).toMatch(/default-src 'self'/); expect(h['Content-Security-Policy']).not.toMatch(/\*\s|http:\/\/|data:[^;]*script/);
    expect(h['X-Content-Type-Options']).toBe('nosniff'); expect(h['X-Frame-Options']).toBe('DENY'); expect(h['Referrer-Policy']).toBeTruthy(); expect(h['Strict-Transport-Security']).toMatch(/max-age=\d{7,}/); expect(h['Permissions-Policy']).toMatch(/camera=\(\)/);
  });
  it('React output is escaped: no dangerouslySetInnerHTML anywhere in the source', () => { const bad = walk(join(root, 'src')).filter((p) => /\.(tsx|ts)$/.test(p) && readFileSync(p, 'utf8').includes('dangerouslySetInnerHTML')).map((p) => p.replace(root + '/', '')); expect(bad).toEqual([]); });
});

describe('controls', () => {
  const tsx = walk(join(root, 'src')).filter((p) => p.endsWith('.tsx'));
  it('no dead buttons: every <button> either has an explicit type, an action, or lives in a file with a form', () => {
    const dead: string[] = []; for (const p of tsx) { const s = readFileSync(p, 'utf8'); const hasForm = /<form\b|<Form\b|action=\{/.test(s); for (const m of s.matchAll(/<button\b([^>]*)>/g)) { const a = m[1]; if (!/type=|onClick|formAction|onPointerDown/.test(a) && !hasForm) dead.push(`${p.replace(root + '/', '')}: ${a.slice(0, 60)}`); } }
    expect(dead).toEqual([]);
  });
  it('every type="button" button does something (onClick, controls another element or opens a dialog)', () => {
    const dead: string[] = []; for (const p of tsx) { const s = readFileSync(p, 'utf8'); for (const m of s.matchAll(/<button\b([^>]*type="button"[^>]*)>/g)) if (!/onClick|aria-controls|aria-expanded|command|popover|formAction/.test(m[1])) dead.push(`${p.replace(root + '/', '')}: ${m[1].slice(0, 60)}`); }
    expect(dead).toEqual([]);
  });
  it('every link has a real destination (no empty or "#" hrefs)', () => { const bad: string[] = []; for (const p of tsx) for (const m of readFileSync(p, 'utf8').matchAll(/href=(?:"([^"]*)"|\{'([^']*)'\})/g)) { const v = m[1] ?? m[2]; if (v === '' || v === '#') bad.push(`${p.replace(root + '/', '')}: href="${v}"`); } expect(bad).toEqual([]); });
});
