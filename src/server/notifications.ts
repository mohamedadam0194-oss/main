import 'server-only';
import { createClient } from '@/lib/supabase/server';

import type { NotificationItem } from '@/lib/notifications';

/** The signed-in person's latest notifications. Row-level security returns their own rows only. */
export async function loadNotifications(limit = 20): Promise<{ items: NotificationItem[]; unread: number } | null> {
  const db = await createClient();
  const [list, count] = await Promise.all([
    db.from('notifications').select('id, title, body, href, created_at, read_at').order('created_at', { ascending: false }).limit(limit),
    db.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null),
  ]);
  if (list.error || count.error) return null;
  return { items: (list.data ?? []).map((n) => ({ id: n.id, title: n.title, body: n.body, href: n.href, createdAt: n.created_at, read: n.read_at !== null })), unread: count.count ?? 0 };
}
