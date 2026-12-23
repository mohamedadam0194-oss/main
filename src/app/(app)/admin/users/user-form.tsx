'use client';
import { useActionState } from 'react';
import { createUser } from './actions';
import { ROLES } from '@/lib/auth/routes';

export function UserForm() {
  const [s, action, pending] = useActionState(createUser, undefined);
  return (
    <form action={action} className="mt-2 flex max-w-sm flex-col gap-2 text-body">
      <input name="email" type="email" placeholder="Email" required className="rounded-control border p-2" />
      <input name="fullName" placeholder="Full name" required className="rounded-control border p-2" />
      <select name="role" required className="rounded-control border p-2">{ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</select>
      <input name="password" type="password" minLength={12} placeholder="Temporary password (12+ chars)" autoComplete="new-password" required className="rounded-control border p-2" />
      {s?.error && <p role="alert" className="text-late-text">{s.error}</p>}
      {s?.ok && <p role="status" className="text-done-text">User created.</p>}
      <button disabled={pending} className="rounded-control bg-ink p-2 text-on-fill disabled:opacity-60">{pending ? 'Saving…' : 'Create user'}</button>
    </form>
  );
}
