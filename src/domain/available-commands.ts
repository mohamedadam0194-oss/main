import { COMMAND_ROLES, REASON_REQUIRED, type Command } from './transitions';
import type { Role } from './status';

/** Subset of an order row (plus two milestones) needed to decide which actions are possible. */
export interface OrderState {
  order_status: string | null; warehouse_status: string | null; delivery_status: string | null;
  delivery_confirmation_status: string | null; payment_status: string | null; registered_at: string | null;
  responsible_department_id?: string | null; responsible_department_code?: string | null;
  preparation_completed_at?: string | null; handover_at?: string | null;
}
export interface ActionDef { command: Command; label: string; reason: boolean; destructive: boolean; needsDepartment: boolean; timeBearing: boolean; reasonLabel?: string }

const LABELS: Partial<Record<Command, string>> = {
  register: 'Register order', warehouse_receive: 'Receive in warehouse', start_preparation: 'Start preparation', complete_preparation: 'Complete preparation',
  mark_ready: 'Mark ready for collection', record_handover: 'Record customer handover', record_delivery: 'Record delivery',
  verify_delivery: 'Verify delivery', reverse_verification: 'Reverse verification', confirm_payment: 'Confirm payment',
  reverse_payment: 'Reverse payment', cancel: 'Cancel order', uncancel: 'Restore cancelled order', reverse_delivery: 'Reverse delivery',
  reassign_department: 'Reassign department', set_delay_reason: 'Set delay reason',
};
/** Commands whose real-world time may differ from the recording time (the client may supply an earlier "actual time"). */
export const TIME_BEARING: readonly Command[] = ['register', 'warehouse_receive', 'start_preparation', 'complete_preparation', 'mark_ready', 'record_handover', 'record_delivery'];
/** The stage actions shown inline on the pending-orders page. */
export const WORKFLOW_COMMANDS: readonly Command[] = ['warehouse_receive', 'start_preparation', 'complete_preparation', 'mark_ready', 'record_handover', 'record_delivery'];

const OPEN = ['New', 'Pending Preparation', 'Preparing', 'Ready for Collection'];

/** State rule for each command, mirroring the DB state machine (docs/db/STATE_MACHINE.md). The database remains the authority; a parity test enforces agreement. */
function stateAllows(c: Command, o: OrderState, role: Role): boolean {
  const s = o.order_status;
  switch (c) {
    case 'register': return s === 'New' && !o.registered_at;
    case 'warehouse_receive': return s === 'New' && !!o.registered_at;
    case 'start_preparation': return s === 'Pending Preparation';
    case 'complete_preparation': return s === 'Preparing' && !o.preparation_completed_at;
    case 'mark_ready': return s === 'Preparing';
    case 'record_handover': return s === 'Ready for Collection' && !o.handover_at;
    case 'record_delivery': return s === 'Ready for Collection' && !!o.handover_at;
    case 'verify_delivery': return s === 'Delivered' && o.delivery_confirmation_status === 'Pending Confirmation';
    case 'reverse_verification': return (s === 'Delivered' || s === 'Completed') && o.delivery_confirmation_status === 'Confirmed';
    case 'confirm_payment': return s === 'Delivered' && o.payment_status === 'Pending';
    case 'reverse_payment': return (s === 'Delivered' || s === 'Completed') && o.payment_status === 'Confirmed';
    case 'cancel': return role === 'sales' ? s === 'New' : s !== null && OPEN.includes(s);      // Sales: own New orders only
    case 'uncancel': return s === 'Cancelled';
    case 'reverse_delivery': return s === 'Delivered' || s === 'Completed';
    case 'reassign_department': return s !== null && s !== 'Completed' && s !== 'Cancelled';
    case 'set_delay_reason': return s !== null && s !== 'Completed' && s !== 'Cancelled';
    default: return false;
  }
}

/** Row scope (mirrors _so_in_scope): warehouse acts only on its department's orders, except receiving registered work. */
function inScope(c: Command, o: OrderState, role: Role): boolean {
  if (role === 'warehouse') return c === 'warehouse_receive' || o.responsible_department_code === 'warehouse';
  return true;
}

/** Actions the UI may offer: role allowed AND state allows. Hidden otherwise, never shown disabled-but-pretending. */
export function availableActions(o: OrderState, role: Role): ActionDef[] {
  return (Object.keys(LABELS) as Command[])
    .filter((c) => COMMAND_ROLES[c].includes(role) && stateAllows(c, o, role) && inScope(c, o, role))
    .map((c) => ({
      command: c, label: LABELS[c]!, reason: REASON_REQUIRED.includes(c),
      destructive: ['cancel', 'uncancel', 'reverse_delivery', 'reverse_verification', 'reverse_payment'].includes(c),
      needsDepartment: c === 'reassign_department', timeBearing: TIME_BEARING.includes(c),
      reasonLabel: c === 'set_delay_reason' ? 'Delay reason' : undefined,
    }));
}

/** The confirmation actions shown on page 3 (delivered orders). */
export const DELIVERED_COMMANDS: readonly Command[] = ['verify_delivery', 'reverse_verification', 'confirm_payment', 'reverse_payment'];
