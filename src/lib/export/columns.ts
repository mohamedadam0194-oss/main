import type { ExportColumn } from './build';

/** Headers that match the import template keep the same name, so an export can be edited and imported again. */
export const ORDER_EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'order_number', header: 'order_number', type: 'text' }, { key: 'external_source', header: 'external_source', type: 'text' }, { key: 'external_reference', header: 'external_reference', type: 'text' },
  { key: 'customer_name', header: 'customer_name', type: 'text', width: 24 }, { key: 'customer_phone', header: 'customer_phone', type: 'text', width: 18 },
  { key: 'sales_representative_name', header: 'sales_representative', type: 'text', width: 20 },
  { key: 'order_received_at', header: 'order_received_at', type: 'datetime', width: 18 }, { key: 'expected_collection_at', header: 'expected_collection_at', type: 'datetime', width: 18 },
  { key: 'order_description', header: 'order_description', type: 'text', width: 40 }, { key: 'order_amount', header: 'order_amount', type: 'number' }, { key: 'order_type', header: 'order_type', type: 'text' },
  { key: 'notes', header: 'notes', type: 'text', width: 30 }, { key: 'additional_info', header: 'additional_info', type: 'text', width: 30 },
  { key: 'order_status', header: 'order_status', type: 'text' }, { key: 'warehouse_status', header: 'warehouse_status', type: 'text' }, { key: 'delivery_status', header: 'delivery_status', type: 'text' },
  { key: 'delivery_confirmation_status', header: 'delivery_confirmation_status', type: 'text' }, { key: 'payment_status', header: 'payment_status', type: 'text' },
  { key: 'responsible_department_name', header: 'responsible_department', type: 'text' }, { key: 'delay_reason', header: 'delay_reason', type: 'text' },
  { key: 'submitted_at', header: 'submitted_at', type: 'datetime', width: 18 }, { key: 'registered_at', header: 'registered_at', type: 'datetime', width: 18 }, { key: 'updated_at', header: 'updated_at', type: 'datetime', width: 18 },
  { key: 'source', header: 'source', type: 'text' }, { key: 'import_batch_id', header: 'import_batch_id', type: 'text', width: 36 },
];
export const PENDING_EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'order_number', header: 'order_number', type: 'text' }, { key: 'customer_name', header: 'customer_name', type: 'text', width: 24 }, { key: 'sales_representative_name', header: 'sales_representative', type: 'text', width: 20 },
  { key: 'order_received_at', header: 'order_received_at', type: 'datetime', width: 18 }, { key: 'order_status', header: 'order_status', type: 'text' }, { key: 'warehouse_status', header: 'warehouse_status', type: 'text' },
  { key: 'delivery_confirmation_status', header: 'delivery_confirmation_status', type: 'text' }, { key: 'payment_status', header: 'payment_status', type: 'text' },
  { key: 'responsible_department_name', header: 'responsible_department', type: 'text' }, { key: 'expected_collection_at', header: 'expected_collection_at', type: 'datetime', width: 18 },
  { key: 'waiting_seconds', header: 'waiting_seconds', type: 'integer' }, { key: 'delay_seconds', header: 'delay_seconds', type: 'integer' }, { key: 'sla_class', header: 'sla_status', type: 'text' },
  { key: 'sla_stage', header: 'sla_stage', type: 'text' }, { key: 'sla_deadline_at', header: 'sla_deadline', type: 'datetime', width: 18 }, { key: 'delay_reason', header: 'delay_reason', type: 'text' },
  { key: 'q_new', header: 'queue_new', type: 'bool' }, { key: 'q_pending_preparation', header: 'queue_pending_preparation', type: 'bool' }, { key: 'q_preparing', header: 'queue_preparing', type: 'bool' },
  { key: 'q_ready', header: 'queue_ready', type: 'bool' }, { key: 'q_delayed', header: 'queue_delayed', type: 'bool' },
  { key: 'q_pending_delivery_confirmation', header: 'queue_pending_delivery_confirmation', type: 'bool' }, { key: 'q_pending_payment', header: 'queue_pending_payment', type: 'bool' },
];
export const DELIVERED_EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'section', header: 'section', type: 'text' }, { key: 'order_number', header: 'order_number', type: 'text' }, { key: 'customer_name', header: 'customer_name', type: 'text', width: 24 },
  { key: 'sales_representative_name', header: 'sales_representative', type: 'text', width: 20 }, { key: 'order_received_at', header: 'order_received_at', type: 'datetime', width: 18 },
  { key: 'delivered_at', header: 'delivered_at', type: 'datetime', width: 18 }, { key: 'confirmed_at', header: 'delivery_confirmed_at', type: 'datetime', width: 18 }, { key: 'confirmed_by_name', header: 'delivery_confirmed_by', type: 'text' },
  { key: 'delivery_confirmation_status', header: 'delivery_confirmation_status', type: 'text' }, { key: 'payment_status', header: 'payment_status', type: 'text' },
  { key: 'payment_confirmed_at', header: 'payment_confirmed_at', type: 'datetime', width: 18 }, { key: 'payment_confirmed_by_name', header: 'payment_confirmed_by', type: 'text' },
  { key: 'payment_amount', header: 'payment_amount', type: 'number' }, { key: 'payment_method', header: 'payment_method', type: 'text' }, { key: 'payment_evidence', header: 'payment_evidence', type: 'text' },
];

/** Presentation of one orders_api row for export (additional_info as "name: value" lines so the file can be imported again). */
export function orderExportRow(r: Record<string, unknown>): Record<string, unknown> {
  const info = r.additional_info;
  return { ...r, additional_info: info && typeof info === 'object' && !Array.isArray(info) ? Object.entries(info as Record<string, unknown>).map(([k, v]) => `${k}: ${String(v)}`).join('\n') : (info ?? '') };
}
