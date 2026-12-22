import { buildMetric, type SegmentsPayload } from '../kpi/engine';
import { METRIC_BY_ID } from '../kpi/dictionary';
import { segN, summarise, dur, num, type StatsPayload, type DurationSummary, type HistPayload, type BinView, binViews } from './stats';

export interface Stage { id: 'awaiting_receipt' | 'awaiting_start' | 'preparing' | 'awaiting_collection'; label: string; closedKey: string; closedMetric: string; closedSegment: string; closedLabel: string }
/** The four stages an order passes through in the warehouse's hands, in order. “Preparing” is active work and the others are waits; all are shown as time in stage so they can be compared. */
export const STAGES: Stage[] = [
  { id: 'awaiting_receipt', label: 'Awaiting warehouse receipt', closedKey: 'receipt', closedMetric: 'wh_receipt', closedSegment: 'valid_pairs', closedLabel: 'Registration → warehouse receipt' },
  { id: 'awaiting_start', label: 'Awaiting preparation start', closedKey: 'wait', closedMetric: 'wh_wait', closedSegment: 'valid_pairs', closedLabel: 'Warehouse receipt → preparation start (wait before preparation)' },
  { id: 'preparing', label: 'Being prepared', closedKey: 'prep', closedMetric: 'avg_preparation', closedSegment: 'valid_pairs', closedLabel: 'Preparation start → ready for collection' },
  { id: 'awaiting_collection', label: 'Ready, awaiting collection', closedKey: 'deliv', closedMetric: 'avg_delivery', closedSegment: 'valid_pairs', closedLabel: 'Ready for collection → delivered' },
];
/** Specs for kpi_stats: closed durations of each stage plus the age of orders currently sitting in each. */
export const WH_STAT_SPECS = [
  ...STAGES.map((s) => ({ key: s.closedKey, metric: s.closedMetric, segment: s.closedSegment })), ...STAGES.map((s) => ({ key: `open_${s.id}`, metric: 'wh_open', segment: s.id })),
  { key: 'delay', metric: 'wh_delayed', segment: 'orders' },
];

export interface WhCard { id: string; label: string; display: string; sub: string | null; metric: string; segment: string; note: string | null }
export interface StageRow { stage: Stage; open: number | null; openMean: number | null; openOldest: number | null; closed: DurationSummary; delayed: number | null }
export interface WarehouseModel {
  cards: WhCard[]; prep: DurationSummary; wait: DurationSummary; status: { id: string; label: string; n: number; metric: string; segment: string }[]; stages: StageRow[];
  longestClosed: StageRow | null; oldestOpen: StageRow | null; delayHist: BinView[]; delayedTotal: number | null; slaConfigured: boolean | null; failed: boolean;
}
const ex = (p: SegmentsPayload | null, metric: string, segs: [string, string][]) => segs.map(([segment, label]) => ({ label, n: segN(p, metric, segment) ?? 0, metric, segment }));

export function buildWarehouse(seg: SegmentsPayload | null, st: StatsPayload | null, hist: HistPayload | null): WarehouseModel {
  const open = (id: string) => segN(seg, 'wh_open', id); const received = segN(seg, 'wh_received', 'orders');
  const prep = summarise('Preparation time (start → ready)', st?.prep, 'avg_preparation', 'valid_pairs', ex(seg, 'avg_preparation', [['invalid_pairs', 'ready recorded before start'], ['missing', 'no preparation start recorded']]));
  const wait = summarise('Wait before preparation (receipt → start)', st?.wait, 'wh_wait', 'valid_pairs', ex(seg, 'wh_wait', [['invalid_pairs', 'start recorded before receipt'], ['missing', 'no warehouse receipt recorded']]));
  const comp = seg ? buildMetric(METRIC_BY_ID.get('delivery_completion')!, seg) : null; void comp;
  const cn = segN(seg, 'wh_completion', 'numerator'), cd = segN(seg, 'wh_completion', 'denominator');
  const delayedStage = (id: string) => segN(seg, 'wh_delayed', `in:${id}`);
  const stages: StageRow[] = STAGES.map((s) => { const o = st?.[`open_${s.id}`]; return { stage: s, open: open(s.id), openMean: o && o.measured > 0 ? num(o.avg) : null, openOldest: o && o.measured > 0 ? num(o.max) : null, delayed: delayedStage(s.id),
    closed: summarise(s.closedLabel, st?.[s.closedKey], s.closedMetric, s.closedSegment, s.closedMetric === 'wh_receipt' ? ex(seg, 'wh_receipt', [['invalid_pairs', 'receipt recorded before registration'], ['missing', 'no registration recorded']]) : s.closedMetric === 'wh_wait' ? wait.excluded : s.closedMetric === 'avg_preparation' ? prep.excluded : ex(seg, 'avg_delivery', [['invalid_pairs', 'delivered before ready'], ['missing', 'no ready time recorded']])) }; });
  const withClosed = stages.filter((s) => s.closed.raw && s.closed.raw.measured > 0); const withOpen = stages.filter((s) => s.openOldest !== null);
  const longestClosed = withClosed.length ? withClosed.reduce((a, b) => ((num(b.closed.raw!.avg) ?? 0) > (num(a.closed.raw!.avg) ?? 0) ? b : a)) : null;
  const oldestOpen = withOpen.length ? withOpen.reduce((a, b) => ((b.openOldest ?? 0) > (a.openOldest ?? 0) ? b : a)) : null;
  const rateOf = cd === null ? null : cd === 0 ? null : ((cn ?? 0) / cd) * 100;
  const card = (id: string, label: string, n: number | null, metric: string, segment: string, note: string | null = null, sub: string | null = null): WhCard => ({ id, label, display: n === null ? 'Unavailable' : n.toLocaleString('en-US'), sub, metric, segment, note });
  return {
    cards: [
      card('received', 'Received by warehouse', received, 'wh_received', 'orders', 'Orders the warehouse received in the period.'),
      card('preparing', 'Preparing', open('preparing'), 'wh_open', 'preparing', 'Being prepared at the end of the period.'),
      card('ready', 'Ready for collection', open('awaiting_collection'), 'wh_open', 'awaiting_collection', 'Ready and not yet delivered at the end of the period.'),
      card('pending', 'Pending preparation', open('awaiting_start'), 'wh_open', 'awaiting_start', 'Received by the warehouse, preparation not started.', open('awaiting_receipt') ? `+ ${open('awaiting_receipt')} registered, awaiting receipt` : null),
      card('delayed', 'Delayed', segN(seg, 'wh_delayed', 'orders'), 'wh_delayed', 'orders', 'Open warehouse orders past their expected date (or over an SLA target).'),
      { id: 'completion', label: 'Preparation completion rate', display: rateOf === null ? 'N/A' : `${rateOf.toFixed(1)}%`, sub: cd ? `${cn ?? 0} of ${cd} ready` : 'no orders received in the period', metric: 'wh_completion', segment: 'denominator', note: 'Of orders the warehouse received in the period, the share that is ready by its end.' },
      { id: 'wait', label: 'Average wait before preparation', display: wait.avg, sub: wait.n ? `n=${wait.n}` : null, metric: 'wh_wait', segment: 'valid_pairs', note: 'Receipt → preparation start, orders started in the period.' },
    ],
    prep, wait,
    status: [{ id: 'awaiting_start', label: 'Pending preparation', n: open('awaiting_start') ?? 0, metric: 'wh_open', segment: 'awaiting_start' }, { id: 'preparing', label: 'Preparing', n: open('preparing') ?? 0, metric: 'wh_open', segment: 'preparing' }, { id: 'awaiting_collection', label: 'Ready for collection', n: open('awaiting_collection') ?? 0, metric: 'wh_open', segment: 'awaiting_collection' }],
    stages, longestClosed, oldestOpen, delayHist: binViews(hist?.delay), delayedTotal: segN(seg, 'wh_delayed', 'orders'), slaConfigured: seg?.sla_configured ?? null, failed: seg === null,
  };
}
export const stageLabel = (id: string) => STAGES.find((s) => s.id === id)?.label ?? id;
export { dur };
