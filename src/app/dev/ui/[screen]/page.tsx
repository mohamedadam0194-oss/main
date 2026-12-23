import { notFound } from 'next/navigation';
import { devUiEnabled } from '@/lib/dev-ui';
import { LoginView } from '@/app/login/login-view';
import { LoginForm } from '@/app/login/login-form';
import { KitScreen } from '@/components/dev/kit-screen';
import { ShellScreen } from '@/components/dev/shell-screen';

const SCREENS: Record<string, () => React.ReactNode> = {
  login: () => <LoginView><LoginForm next="" /></LoginView>,
  kit: () => <ShellScreen><KitScreen /></ShellScreen>,
  shell: () => <ShellScreen><div className="space-y-2"><h1 className="text-title">Overview</h1><p className="text-body text-muted">Sample content area.</p></div></ShellScreen>,
};
export function generateStaticParams() { return Object.keys(SCREENS).map((screen) => ({ screen })); }

export default async function DevUiPage({ params }: { params: Promise<{ screen: string }> }) {
  if (!devUiEnabled()) notFound();
  const { screen } = await params; const render = SCREENS[screen]; if (!render) notFound();
  return <>{render()}</>;
}
