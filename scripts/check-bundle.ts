/** Fails if the client bundle (.next/static) or public files contain server-only secrets. Run after `npm run build`. */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const roots = ['.next/static', 'public'];
const forbidden = [/SUPABASE_SERVICE_ROLE_KEY/, /service_role/, /admin_upsert_profile/, /authorize_export/, /transition_order/];
// JWT-shaped secrets (service keys are JWTs with role claim): eyJ... .eyJ... .sig
const jwt = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/;
function* walk(d: string): Generator<string> { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) yield* walk(p); else yield p; } }
if (!existsSync('.next/static')) { console.error('No build output: run `npm run build` first.'); process.exit(2); }
let files = 0; const hits: string[] = [];
for (const r of roots.filter(existsSync)) for (const f of walk(r)) {
  if (!/\.(js|css|html|json|map|txt)$/.test(f)) continue;
  files++;
  const t = readFileSync(f, 'utf8');
  for (const re of [...forbidden, jwt]) if (re.test(t)) hits.push(`${f}: ${re}`);
}
if (hits.length) { console.error('Secret-like content in client output:\n' + hits.join('\n')); process.exit(1); }
console.log(`bundle check passed: ${files} client files scanned, no service-role references or JWT-shaped strings`);
