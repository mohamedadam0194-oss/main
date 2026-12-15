import type { Role } from './status';

/** Mirrors public.update_order's rules for showing the Edit control (the database remains the authority). */
export function canEditOrder(role: Role, o: { order_status: string | null; registered_at: string | null }): boolean {
  if (role === 'administrator') return true;
  if (role === 'sales_operations') return o.order_status !== 'Completed' && o.order_status !== 'Cancelled';
  if (role === 'sales') return o.order_status === 'New' && o.registered_at === null;
  return false;
}
