import { loadNotifications } from '@/server/notifications';
import { NotificationBell } from './notification-bell';

/** Server side of the bell: loads the signed-in person's items. If they cannot be loaded the bell is simply left out rather than showing a wrong count. */
export async function NotificationSlot() {
  const data = await loadNotifications();
  return data ? <NotificationBell items={data.items} unread={data.unread} /> : null;
}
