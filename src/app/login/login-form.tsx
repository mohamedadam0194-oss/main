'use client';
import { useActionState, useState } from 'react';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { signIn } from './actions';
import { BTN_PRIMARY, INPUT } from '@/components/ui/styles';

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signIn, undefined);
  const [show, setShow] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-4" aria-busy={pending}>
      <input type="hidden" name="next" value={next} />
      <label className="flex flex-col gap-1.5 text-body font-medium">Email
        <input name="email" type="email" autoComplete="username" required autoFocus className={INPUT} aria-invalid={state?.error ? true : undefined} />
      </label>
      <label className="flex flex-col gap-1.5 text-body font-medium">Password
        <span className="relative block">
          <input name="password" type={show ? 'text' : 'password'} autoComplete="current-password" required className={`${INPUT} pe-12`} aria-invalid={state?.error ? true : undefined} />
          <button type="button" onClick={() => setShow((v) => !v)} aria-pressed={show} aria-label={show ? 'Hide password' : 'Show password'}
            className="absolute inset-y-0 end-0 grid w-11 place-items-center rounded-e-control text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-brand">
            {show ? <EyeOff size={20} aria-hidden /> : <Eye size={20} aria-hidden />}
          </button>
        </span>
      </label>
      {state?.error && <p role="alert" className="rounded-control bg-late-bg px-3 py-2 text-body text-late-text">{state.error}</p>}
      <button type="submit" disabled={pending} className={BTN_PRIMARY}>{pending ? <><LoaderCircle size={18} className="animate-spin" aria-hidden /> Signing in…</> : 'Sign in'}</button>
    </form>
  );
}
