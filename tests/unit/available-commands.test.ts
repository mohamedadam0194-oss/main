import { describe, it, expect } from 'vitest';
import { availableActions, type OrderState } from '@/domain/available-commands';
import { COMMAND_ROLES } from '@/domain/transitions';
import { ROLES } from '@/domain/status';

const base: OrderState = { responsible_department_code: null,  order_status: 'New', warehouse_status: null, delivery_status: 'Not Delivered', delivery_confirmation_status: null, payment_status: 'Pending', registered_at: null };
const cmds = (o: Partial<OrderState>, r: (typeof ROLES)[number]) => availableActions({ ...base, ...o }, r).map((a) => a.command);

describe('available actions (role AND state)', () => {
  it('new unregistered order', () => {
    expect(cmds({}, 'sales_operations').sort()).toEqual(['cancel', 'reassign_department', 'register', 'set_delay_reason']);
    expect(cmds({}, 'warehouse')).toEqual([]);
    expect(cmds({}, 'finance')).toEqual([]);
    expect(cmds({}, 'sales')).toEqual(['cancel']);
  });
  it('registered New order can be received by warehouse', () => { expect(cmds({ registered_at: 'x' }, 'warehouse')).toEqual(['warehouse_receive']); });
  it('payment before delivery is never offered', () => {
    for (const s of ['New', 'Pending Preparation', 'Preparing', 'Ready for Collection']) expect(cmds({ order_status: s, registered_at: 'x' }, 'finance')).toEqual([]);
  });
  it('delivered order: verify for sales ops, payment for finance, reversal rules', () => {
    const d = { order_status: 'Delivered', delivery_status: 'Delivered', delivery_confirmation_status: 'Pending Confirmation', payment_status: 'Pending' };
    expect(cmds(d, 'sales_operations').sort()).toEqual(['reassign_department', 'set_delay_reason', 'verify_delivery']);
    expect(cmds(d, 'finance')).toEqual(['confirm_payment']);
    expect(cmds(d, 'administrator').sort()).toEqual(['confirm_payment', 'reassign_department', 'reverse_delivery', 'set_delay_reason', 'verify_delivery']);
  });
  it('warehouse workflow actions follow the stage, milestones and department scope', () => {
    const w = { responsible_department_code: 'warehouse', registered_at: 'x' };
    expect(cmds({ ...w, order_status: 'Pending Preparation' }, 'warehouse').sort()).toEqual(['set_delay_reason', 'start_preparation']);
    expect(cmds({ ...w, order_status: 'Preparing' }, 'warehouse').sort()).toEqual(['complete_preparation', 'mark_ready', 'set_delay_reason']);
    expect(cmds({ ...w, order_status: 'Preparing', preparation_completed_at: 't' }, 'warehouse').sort()).toEqual(['mark_ready', 'set_delay_reason']);
    expect(cmds({ ...w, order_status: 'Ready for Collection' }, 'warehouse').sort()).toEqual(['record_handover', 'set_delay_reason']);
    expect(cmds({ ...w, order_status: 'Ready for Collection', handover_at: 't' }, 'warehouse').sort()).toEqual(['record_delivery', 'set_delay_reason']);
    expect(cmds({ ...w, order_status: 'Preparing', responsible_department_code: 'finance' }, 'warehouse')).toEqual([]);   // reassigned away: out of scope
  });
  it('completed order offers only reversals', () => {
    const c = { order_status: 'Completed', delivery_status: 'Delivered', delivery_confirmation_status: 'Confirmed', payment_status: 'Confirmed' };
    expect(cmds(c, 'sales_operations')).toEqual(['reverse_verification']);
    expect(cmds(c, 'finance')).toEqual(['reverse_payment']);
    expect(cmds(c, 'warehouse')).toEqual([]);
  });
  it('cancelled: only administrator can restore', () => {
    for (const r of ROLES) expect(cmds({ order_status: 'Cancelled' }, r)).toEqual(r === 'administrator' ? ['uncancel'] : []);
  });
  it('never offers a command the role may not run', () => {
    for (const r of ROLES) for (const s of ['New', 'Pending Preparation', 'Preparing', 'Ready for Collection', 'Delivered', 'Completed', 'Cancelled'])
      for (const a of availableActions({ ...base, order_status: s, registered_at: 'x', delivery_confirmation_status: 'Pending Confirmation' }, r)) expect(COMMAND_ROLES[a.command]).toContain(r);
  });
  it('reversals and cancellation require a reason', () => {
    const a = availableActions({ ...base, order_status: 'Cancelled' }, 'administrator')[0]; expect(a.reason).toBe(true);
  });
});
