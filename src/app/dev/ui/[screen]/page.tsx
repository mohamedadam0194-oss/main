import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { devUiEnabled } from '@/lib/dev-ui';
import { LoginView } from '@/app/login/login-view';
import { LoginForm } from '@/app/login/login-form';
import { KitScreen } from '@/components/dev/kit-screen';
import { SampleOverview, SampleAnalytics } from '@/components/dev/sample-overview';
import { SheetFrame } from '@/components/orders/sheet-frame';
import { OrderSheetBody } from '@/components/orders/order-sheet';
import { SampleOrders, SamplePending, SampleDelivered, SampleEmpty } from '@/components/dev/sample-lists';
import { SampleOrderPage, SampleOrderForm, SampleImport } from '@/components/dev/sample-order';
import { ShellScreen } from '@/components/dev/shell-screen';

const SCREENS: Record<string, () => React.ReactNode> = {
  login: () => <LoginView><LoginForm next="" /></LoginView>,
  kit: () => <ShellScreen><KitScreen /></ShellScreen>,
  overview: () => <ShellScreen><h1 className="mb-4 text-title">Overview</h1><SampleOverview /></ShellScreen>,
  sheet: () => <ShellScreen><h1 className="mb-4 text-title">Overview</h1><SampleOverview /><SheetFrame title="Order SO-10482"><OrderSheetBody id="00000000-0000-4000-8000-000000000001" next="Record customer handover" o={{ customer_name: 'Nile Trading Co.', order_status: 'Ready for collection', delivery_status: 'Pending delivery', payment_status: 'Payment pending', warehouse_status: 'Ready', delivery_confirmation_status: 'Not delivered', order_received_at: '2026-03-10T08:30:00Z', expected_collection_at: '2026-03-12T09:00:00Z', sales_representative_name: 'Mona Hassan', responsible_department_name: 'Warehouse', waiting_seconds: 190000, delay_reason: 'Customer asked to collect on Thursday' }} /></SheetFrame></ShellScreen>,
  orders: () => <ShellScreen><SampleOrders /></ShellScreen>,
  pending: () => <ShellScreen><SamplePending /></ShellScreen>,
  'pending-board': () => <ShellScreen><SamplePending view="board" /></ShellScreen>,
  delivered: () => <ShellScreen><SampleDelivered /></ShellScreen>,
  order: () => <ShellScreen><SampleOrderPage /></ShellScreen>,
  'order-early': () => <ShellScreen><SampleOrderPage stage="early" /></ShellScreen>,
  'order-new': () => <ShellScreen><SampleOrderForm /></ShellScreen>,
  import: () => <ShellScreen><SampleImport /></ShellScreen>,
  analytics: () => <ShellScreen><SampleAnalytics /></ShellScreen>,
  empty: () => <ShellScreen><SampleEmpty /></ShellScreen>,
  shell: () => <ShellScreen><div className="space-y-2"><h1 className="text-title">Overview</h1><p className="text-body text-muted">Sample content area.</p></div></ShellScreen>,
};
export function generateStaticParams() { return Object.keys(SCREENS).map((screen) => ({ screen })); }

async function Screen({ params }: { params: Promise<{ screen: string }> }) {
  if (!devUiEnabled()) notFound();
  const { screen } = await params; const render = SCREENS[screen]; if (!render) notFound();
  return <>{render()}</>;
}

export default function DevUiPage({ params }: { params: Promise<{ screen: string }> }) { return <Suspense fallback={null}><Screen params={params} /></Suspense>; }
