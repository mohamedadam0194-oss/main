/** Exactly six primary pages, in the required order. `label` is the full name (accessible name and page title); `short` is the visible label. */
export const PRIMARY_PAGES = [
  { href: '/dashboard', label: 'Overview Dashboard', short: 'Overview' },
  { href: '/orders', label: 'Add & Manage Orders', short: 'Orders' },
  { href: '/delivered', label: 'Delivered Orders', short: 'Delivered' },
  { href: '/pending', label: 'Pending Orders', short: 'Pending' },
  { href: '/analytics', label: 'Full Analytics & Business Intelligence', short: 'Analytics' },
  { href: '/reports', label: 'Reports & Complete History', short: 'Reports' },
] as const;

export const ADMIN_PAGES = [
  { href: '/admin/users', label: 'Users', short: 'Users' },
  { href: '/admin/settings', label: 'System settings', short: 'Settings' },
] as const;

/** The bottom bar on phones: four pages and "More". */
export const BAR_PAGES = ['/dashboard', '/orders', '/pending', '/delivered'] as const;

export function isActive(current: string, href: string): boolean {
  return current === href || current.startsWith(href + '/');
}
