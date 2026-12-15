/** Exactly six primary pages, in the required order. Anything else (detail, admin) is nested and not a primary page. */
export const PRIMARY_PAGES = [
  { href: '/dashboard', label: 'Overview Dashboard' },
  { href: '/orders', label: 'Add & Manage Orders' },
  { href: '/delivered', label: 'Delivered Orders' },
  { href: '/pending', label: 'Pending Orders' },
  { href: '/analytics', label: 'Full Analytics & Business Intelligence' },
  { href: '/reports', label: 'Reports & Complete History' },
] as const;

export const ADMIN_PAGES = [
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/settings', label: 'System settings' },
] as const;

export function isActive(current: string, href: string): boolean {
  return current === href || current.startsWith(href + '/');
}
