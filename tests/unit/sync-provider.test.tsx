import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }), usePathname: () => '/orders' }));
vi.mock('@/lib/supabase/browser', () => ({ createClient: () => ({}) }));
import { SyncProvider } from '@/components/realtime/sync-provider';

describe('connection indicator', () => {
  it('is a polite live region with a text label (not colour alone) and starts as "Connecting…"', () => {
    const h = renderToStaticMarkup(<SyncProvider />);
    expect(h).toContain('role="status"'); expect(h).toContain('aria-live="polite"'); expect(h).toContain('Connecting…'); expect(h).toContain('data-sync-status="connecting"');
  });
});
