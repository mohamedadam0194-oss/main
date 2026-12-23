import 'server-only';
import { createSign } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';

/** Phone push through Firebase Cloud Messaging (HTTP v1). Does nothing until FIREBASE_SERVICE_ACCOUNT (the service-account JSON) is set on the server. */
interface ServiceAccount { project_id: string; client_email: string; private_key: string }

function account(): ServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT; if (!raw) return null;
  try { const a = JSON.parse(raw) as ServiceAccount; return a.project_id && a.client_email && a.private_key ? a : null; } catch { return null; }
}
const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url');

let cached: { token: string; exp: number } | null = null;
async function accessToken(a: ServiceAccount): Promise<string | null> {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64(JSON.stringify({ iss: a.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = createSign('RSA-SHA256').update(`${head}.${claim}`).sign(a.private_key).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }) });
  if (!res.ok) return null;
  const j = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!j.access_token) return null;
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return j.access_token;
}

/** Sends one push per unsent notification to each of the recipient's phones. Never throws: a failed push must not fail the action that caused it. */
export async function dispatchPush(): Promise<void> {
  try {
    const a = account(); if (!a) return;
    const db = createAdminClient();
    const { data, error } = await db.rpc('claim_push_batch' as never, { p_limit: 50 } as never) as unknown as { data: { title: string; body: string; href: string; token: string }[] | null; error: unknown };
    if (error || !data || data.length === 0) return;
    const at = await accessToken(a); if (!at) return;
    await Promise.all(data.map(async (m) => {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${a.project_id}/messages:send`, { method: 'POST', headers: { authorization: `Bearer ${at}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: { token: m.token, notification: { title: m.title, body: m.body }, data: { href: m.href }, android: { priority: 'HIGH', notification: { channel_id: 'default', icon: 'ic_stat_notify', color: '#CC3333' } } } }) });
      if (res.status === 404 || res.status === 400) { const t = await res.text(); if (/UNREGISTERED|NOT_FOUND|INVALID_ARGUMENT/.test(t)) await db.rpc('remove_device_token' as never, { p_token: m.token } as never); }
    }));
  } catch { /* push is best effort */ }
}
