'use client';
import { useActionState } from 'react';
import { signIn } from './actions';

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signIn, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="next" value={next} />
      <label className="flex flex-col gap-1 text-sm">Email
        <input name="email" type="email" autoComplete="username" required className="rounded border p-2" />
      </label>
      <label className="flex flex-col gap-1 text-sm">Password
        <input name="password" type="password" autoComplete="current-password" required className="rounded border p-2" />
      </label>
      {state?.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      <button type="submit" disabled={pending} className="rounded bg-black p-2 text-white disabled:opacity-60">{pending ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}
