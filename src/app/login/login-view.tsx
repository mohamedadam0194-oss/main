import { EelafLogo } from '@/components/brand/eelaf-logo';
import { ForkPath } from '@/components/brand/fork-path';

export function LoginView({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-screen bg-canvas min-[900px]:grid-cols-2">
      <section className="flex flex-col justify-center px-6 py-10 min-[900px]:px-16">
        <div className="mx-auto flex w-full max-w-sm flex-col gap-6">
          <div className="flex flex-col gap-2"><EelafLogo height={44} label="EELAF" className="my-2" /><span className="text-section text-muted">Sales Operations</span></div>
          <div><h1 className="text-title">Sign in</h1><p className="mt-1 text-body text-muted">Use the account your administrator created for you.</p></div>
          {children}
        </div>
      </section>
      <section aria-hidden className="hidden items-center justify-center bg-sunken p-10 min-[900px]:flex">
        <div className="w-full max-w-xl"><ForkPath className="w-full" />
          <p className="mx-auto mt-6 max-w-md text-center text-section text-ink">Every order, one path: received, prepared, delivered, then verified and paid.</p></div>
      </section>
    </main>
  );
}
