import { COMMAND_ROLES, REASON_REQUIRED, type Command } from './transitions';
import type { Role } from './status';

/** Subset of an order row needed to decide which actions are possible. */
export interface OrderState {
  order_status: string | null; warehouse_status: string | null; delivery_status: string | null;
  delivery_confirmation_status: string | null; payment_status: string | null; registered_at: string | null;
}
export interface ActionDef { command: Command; label: string; reason: boolean; destructive: boolean }

const LABELS: Partial<Record<Command, string>> = {
  register: 'Register order', warehouse_receive: 'Receive in warehouse', start_preparation: 'Start preparation',
  mark_ready: 'Mark ready for collection', record_handover: 'Record customer handover', record_delivery: 'Record delivery',
  verify_delivery: 'Verify delivery', reverse_verification: 'Reverse verification', confirm_payment: 'Confirm payment',
  reverse_payment: 'Reverse payment', cancel: 'Cancel order', uncancel: 'Restore cancelled order', reverse_delivery: 'Reverse delivery',
};

/** State rule for each command, mirroring the DB state machine (docs/db/STATE_MACHINE.md). The database remains the authority. */
function stateAllows(c: Command, o: OrderState): boolean {
  const s = o.order_status;
  switch (c) {
    case 'register': return s === 'New' && !o.registered_at;
    case 'warehouse_receive': return s === 'New' && !!o.registered_at;
    case 'start_preparation': return s === 'Pending Preparation';
    case 'mark_ready': return s === 'Preparing';
    case 'record_handover': return s === 'Ready for Collection';
    case 'record_delivery': return s === 'Ready for Collection';
    case 'verify_delivery': return s === 'Delivered' && o.delivery_confirmation_status === 'Pending Confirmation';
    case 'reverse_verification': return (s === 'Delivered' || s === 'Completed') && o.delivery_confirmation_status === 'Confirmed';
    case 'confirm_payment': return s === 'Delivered' && o.payment_status === 'Pending';
    case 'reverse_payment': return (s === 'Delivered' || s === 'Completed') && o.payment_status === 'Confirmed';
    case 'cancel': return s !== null && ['New', 'Pending Preparation', 'Preparing', 'Ready for Collection'].includes(s);
    case 'uncancel': return s === 'Cancelled';
    case 'reverse_delivery': return s === 'Delivered' || s === 'Completed';
    default: return false;
  }
}

/** Actions the UI may offer: role allowed AND state allows. Hidden otherwise, never shown disabled-but-pretending. */
export function availableActions(o: OrderState, role: Role): ActionDef[] {
  return (Object.keys(LABELS) as Command[])
    .filter((c) => COMMAND_ROLES[c].includes(role) && stateAllows(c, o))
    .map((c) => ({ command: c, label: LABELS[c]!, reason: REASON_REQUIRED.includes(c), destructive: ['cancel', 'uncancel', 'reverse_delivery', 'reverse_verification', 'reverse_payment'].includes(c) }));
}
