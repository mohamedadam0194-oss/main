/** Single source of truth for status vocabularies. Tests assert these equal the DB CHECK constraints. */
export const ORDER_STATUSES = ['New','Pending Preparation','Preparing','Ready for Collection','Delivered','Completed','Cancelled'] as const;
export const WAREHOUSE_STATUSES = ['Pending Preparation','Preparing','Ready for Collection'] as const;
export const DELIVERY_STATUSES = ['Not Delivered','Delivered'] as const;
export const DELIVERY_CONFIRMATION_STATUSES = ['Pending Confirmation','Confirmed'] as const;
export const PAYMENT_STATUSES = ['Pending','Confirmed'] as const;
export const ROLES = ['administrator','sales_operations','sales','warehouse','finance'] as const;
export const EVENT_TYPES = [
  'order_submitted','order_created','order_registered','order_edited','warehouse_received','preparation_started',
  'preparation_completed','ready_for_collection','customer_handover','delivery_recorded','delivery_verified',
  'delivery_verification_reversed','payment_confirmed','payment_reversed','order_completed','order_reopened',
  'order_cancelled','order_uncancelled','rep_reassigned','department_reassigned','delay_reason_set',
  'correction_applied','delivery_reversed','note_added','duplicate_flagged','duplicate_overridden',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type WarehouseStatus = (typeof WAREHOUSE_STATUSES)[number];
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
export type DeliveryConfirmationStatus = (typeof DELIVERY_CONFIRMATION_STATUSES)[number];
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export type Role = (typeof ROLES)[number];
export type EventType = (typeof EVENT_TYPES)[number];
