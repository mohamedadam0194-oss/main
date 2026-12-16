/** SLA classes and their presentation. The classification itself is computed by the database (app_private.sla_classify); this twin exists so the UI
 *  and tests share the same boundaries, and a parity test proves both agree. */
export const SLA_CLASSES = ['within', 'approaching', 'breached', 'completed_within', 'completed_outside', 'unavailable'] as const;
export type SlaClass = (typeof SLA_CLASSES)[number];

export const SLA_LABELS: Record<SlaClass, string> = {
  within: 'Within SLA', approaching: 'Approaching SLA breach', breached: 'SLA breached',
  completed_within: 'Completed within SLA', completed_outside: 'Completed outside SLA', unavailable: 'SLA not configured',
};
export const SLA_TONES: Record<SlaClass, 'blue' | 'yellow' | 'red' | 'green' | 'gray'> = {
  within: 'blue', approaching: 'yellow', breached: 'red', completed_within: 'green', completed_outside: 'red', unavailable: 'gray',
};
export const SLA_STAGES = [
  { key: 'registration', label: 'Registration' }, { key: 'preparation_start', label: 'Preparation start' }, { key: 'preparation_completion', label: 'Preparation completion' },
  { key: 'ready_to_delivery', label: 'Ready to delivery' }, { key: 'delivery_to_verification', label: 'Delivery to verification' }, { key: 'delivery_to_payment', label: 'Delivery to payment' },
] as const;
export type SlaStage = (typeof SLA_STAGES)[number]['key'];
export const stageLabel = (k: string) => SLA_STAGES.find((s) => s.key === k)?.label ?? k;

/** elapsed == target is not a breach; approaching starts at elapsed >= warning; unknown inputs are "unavailable", never "within". */
export function classifySla(target: number | null, warning: number | null, elapsed: number | null, closed: boolean): SlaClass {
  if (target === null || elapsed === null) return 'unavailable';
  if (closed) return elapsed <= target ? 'completed_within' : 'completed_outside';
  if (elapsed > target) return 'breached';
  if (warning !== null && elapsed >= warning) return 'approaching';
  return 'within';
}
