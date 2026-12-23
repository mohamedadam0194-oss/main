'use client';
import { useEffect, useRef, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell } from 'lucide-react';
import { Menu, MenuPopup } from '@/components/ui/menu';
import { markNotificationsReadAction } from '@/app/(app)/notifications/actions';
import { registerDeviceAction } from '@/app/(app)/notifications/device';
import type { NotificationItem } from '@/lib/notifications';

type LocalNotifications = {
  requestPermissions: () => Promise<{ display: string }>;
  schedule: (o: { notifications: { id: number; title: string; body: string; extra?: unknown }[] }) => Promise<unknown>;
  addListener: (e: string, cb: (a: { notification: { extra?: { href?: string } } }) => void) => unknown;
};
const nativeLocal = (): LocalNotifications | null => {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { LocalNotifications?: LocalNotifications } } }).Capacitor;
  return cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications ?? null : null;
};
type PushPlugin = {
  requestPermissions: () => Promise<{ receive: string }>; register: () => Promise<void>;
  addListener: (e: string, cb: (a: never) => void) => unknown;
};
const nativePush = (): PushPlugin | null => {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { PushNotifications?: PushPlugin } } }).Capacitor;
  return cap?.isNativePlatform?.() ? cap.Plugins?.PushNotifications ?? null : null;
};
const numericId = (uuid: string) => parseInt(uuid.replace(/-/g, '').slice(0, 7), 16);   // Android wants a 32-bit integer per notification
const SEEN_KEY = 'so-notified-at';

function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}

/** The bell in the header. It refreshes itself every minute while the page is visible, and inside the phone app it also raises a system notification for each new unread item. */
export function NotificationBell({ items, unread }: { items: NotificationItem[]; unread: number }) {
  const router = useRouter(); const [pending, start] = useTransition(); const listenerSet = useRef(false);

  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') router.refresh(); }, 60000);
    return () => clearInterval(t);
  }, [router]);

  // Phone push: ask permission, register with Firebase, and hand the device token to the server. Without Firebase configured in the app build, registration simply fails and in-app alerts keep working.
  useEffect(() => {
    const pn = nativePush(); if (!pn) return;
    void pn.addListener('registration', ((t: { value: string }) => { void registerDeviceAction(t.value); }) as never);
    void pn.addListener('pushNotificationActionPerformed', ((a: { notification: { data?: { href?: string } } }) => { const h = a.notification.data?.href; if (h && h.startsWith('/')) router.push(h); }) as never);
    void pn.requestPermissions().then((p) => { if (p.receive === 'granted') void pn.register().catch(() => undefined); }).catch(() => undefined);
  }, [router]);

  useEffect(() => {
    const ln = nativeLocal(); if (!ln) return;
    if (!listenerSet.current) { listenerSet.current = true; ln.addListener('localNotificationActionPerformed', (a) => { const h = a.notification.extra?.href; if (h && h.startsWith('/')) router.push(h); }); }
    const last = Number(localStorage.getItem(SEEN_KEY) ?? 0);
    if (!last) { localStorage.setItem(SEEN_KEY, String(Date.now())); void ln.requestPermissions(); return; }   // first run: ask permission, do not replay old items
    const fresh = items.filter((n) => !n.read && new Date(n.createdAt).getTime() > last);
    if (fresh.length === 0) return;
    localStorage.setItem(SEEN_KEY, String(Date.now()));
    void ln.requestPermissions().then((p) => { if (p.display === 'granted') void ln.schedule({ notifications: fresh.map((n) => ({ id: numericId(n.id), title: n.title, body: n.body, extra: { href: n.href } })) }); });
  }, [items, router]);

  const markAll = () => start(async () => { await markNotificationsReadAction(); router.refresh(); });
  return (
    <Menu.Root>
      <Menu.Trigger className="relative grid size-10 place-items-center rounded-control hover:bg-sunken data-[popup-open]:bg-sunken" aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}>
        <Bell size={20} aria-hidden />
        {unread > 0 && <span aria-hidden className="absolute end-1 top-1 grid min-w-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-semibold leading-4 text-on-fill">{unread > 9 ? '9+' : unread}</span>}
      </Menu.Trigger>
      <MenuPopup>
        <div className="flex w-80 max-w-[85vw] items-center justify-between gap-3 px-3 py-2">
          <span className="text-section">Notifications</span>
          {unread > 0 && <button type="button" onClick={markAll} disabled={pending} className="text-note text-brand underline disabled:opacity-60">Mark all read</button>}
        </div>
        <ul className="max-h-96 overflow-y-auto border-t border-line">
          {items.length === 0 ? <li className="px-3 py-6 text-center text-body text-muted">No notifications yet.</li> : items.map((n) => (
            <li key={n.id} className="border-b border-line last:border-b-0">
              <Link href={n.href} onClick={() => { if (!n.read) void markNotificationsReadAction([n.id]); }} className={`block px-3 py-2 hover:bg-sunken ${n.read ? '' : 'bg-brand-soft'}`}>
                <span className="flex items-center justify-between gap-2"><span className="text-body font-medium">{n.title}</span>{!n.read && <span className="text-note font-medium text-brand">New</span>}</span>
                <span className="block text-body text-ink">{n.body}</span>
                <span className="block text-note text-muted">{ago(n.createdAt)}</span>
              </Link>
            </li>))}
        </ul>
      </MenuPopup>
    </Menu.Root>
  );
}
