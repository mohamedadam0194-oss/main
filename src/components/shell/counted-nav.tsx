import { createClient } from '@/lib/supabase/server';
import { getQueueCounts } from '@/server/pending-list';
import { getDeliveredCounts } from '@/server/delivered-list';
import { NavLinks, type NavCounts } from './nav-links';
import { MobileNav } from './mobile-nav';

/** Open orders (Pending) and orders awaiting verification (Delivered) for the signed-in role. A failed read shows no count rather than a wrong one. */
export async function loadNavCounts(): Promise<NavCounts> {
  try {
    const db = await createClient();
    const [p, d] = await Promise.all([getQueueCounts(db), getDeliveredCounts(db)]);
    return { pending: p?.total_unique ?? null, delivered: d?.pending_confirmation ?? null };
  } catch { return { pending: null, delivered: null }; }
}

export async function CountedSidebarNav({ isAdmin }: { isAdmin: boolean }) { return <NavLinks isAdmin={isAdmin} counts={await loadNavCounts()} />; }
export async function CountedMobileNav({ isAdmin }: { isAdmin: boolean }) { return <MobileNav isAdmin={isAdmin} counts={await loadNavCounts()} />; }
