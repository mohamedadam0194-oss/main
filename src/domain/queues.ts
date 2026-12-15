/** The seven operational queues of page 4. They are filters over the same orders, so an order can appear in several. */
export const QUEUES = [
  { key: 'new', flag: 'q_new', label: 'New Orders', hint: 'Not yet received by the warehouse (submitted or newly registered).' },
  { key: 'pending_preparation', flag: 'q_pending_preparation', label: 'Pending Warehouse Preparation', hint: 'Received by the warehouse, preparation not started.' },
  { key: 'preparing', flag: 'q_preparing', label: 'Preparing', hint: 'Preparation in progress.' },
  { key: 'ready', flag: 'q_ready', label: 'Ready for Collection', hint: 'Prepared, waiting for handover and delivery.' },
  { key: 'delayed', flag: 'q_delayed', label: 'Delayed Orders', hint: 'A delay reason is recorded or the expected collection date has passed.' },
  { key: 'pending_delivery_confirmation', flag: 'q_pending_delivery_confirmation', label: 'Pending Delivery Confirmation', hint: 'Delivered, awaiting Sales Operations verification.' },
  { key: 'pending_payment', flag: 'q_pending_payment', label: 'Pending Payment Confirmation', hint: 'Delivered, awaiting Finance confirmation.' },
] as const;
export type QueueKey = (typeof QUEUES)[number]['key'];
export const QUEUE_KEYS = QUEUES.map((q) => q.key) as unknown as readonly [QueueKey, ...QueueKey[]];

export const WARNINGS = [
  { key: 'overdue', flag: 'collection_overdue', label: 'Collection overdue' },
  { key: 'approaching', flag: 'collection_approaching', label: 'Collection due within 24 h' },
  { key: 'long_wait', flag: 'long_wait', label: 'Waiting more than 48 h in this stage' },
] as const;
export type WarningKey = (typeof WARNINGS)[number]['key'];
