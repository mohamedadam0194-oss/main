/** Client-side mirror of the DB transition service (single authority stays in Postgres: public.transition_order). A test asserts parity. */
import type { Role } from './status';

export const COMMANDS = ['register','warehouse_receive','start_preparation','complete_preparation','mark_ready','record_handover','record_delivery',
  'verify_delivery','reverse_verification','confirm_payment','reverse_payment','cancel','uncancel','reverse_delivery','apply_correction',
  'reassign_department','set_delay_reason'] as const;
export type Command = (typeof COMMANDS)[number];

export const COMMAND_ROLES: Record<Command, readonly Role[]> = {
  register: ['administrator','sales_operations'],
  warehouse_receive: ['administrator','warehouse'],
  start_preparation: ['administrator','warehouse'],
  complete_preparation: ['administrator','warehouse'],
  mark_ready: ['administrator','warehouse'],
  record_handover: ['administrator','warehouse','sales_operations'],
  record_delivery: ['administrator','warehouse','sales_operations'],
  verify_delivery: ['administrator','sales_operations'],
  reverse_verification: ['administrator','sales_operations'],
  confirm_payment: ['administrator','finance'],
  reverse_payment: ['administrator','finance'],
  cancel: ['administrator','sales_operations','sales'],       // sales: own, New only (enforced in DB)
  uncancel: ['administrator'],
  reverse_delivery: ['administrator'],
  apply_correction: ['administrator'],
  reassign_department: ['administrator','sales_operations'],
  set_delay_reason: ['administrator','sales_operations','warehouse'],
};
export const REASON_REQUIRED: readonly Command[] = ['reverse_verification','reverse_payment','cancel','uncancel','reverse_delivery','apply_correction','set_delay_reason'];

export const canRun = (role: Role, command: Command) => COMMAND_ROLES[command].includes(role);

export const ERROR_CODES = { SO001: 'invalid_transition', SO002: 'stale_version', SO003: 'forbidden', SO004: 'validation', SO005: 'idempotency_conflict' } as const;
export type TransitionErrorKind = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
