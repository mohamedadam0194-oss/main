import type { SegmentsPayload } from '../kpi/engine';
import { segN, dur, num, type Stat, type StatsPayload } from './stats';

export type StageKind = 'waiting' | 'active' | 'mixed';
export interface EStage { id: 's1' | 's2' | 's3' | 's4' | 's5'; label: string; short: string; kind: StageKind; closedMetric: string; closedSegment: string; overlap: boolean; kindNote: string }
/** The five stages of the chain. Waiting vs active is stated only where events support it (see kindNote). s4 and s5 start together at delivery and overlap. */
export const E_STAGES: EStage[] = [
  { id: 's1', label: 'Warehouse receipt → preparation start', short: 'Receipt → start', kind: 'waiting', closedMetric: 'wh_wait', closedSegment: 'valid_pairs', overlap: false, kindNote: 'Queue before work begins: waiting.' },
  { id: 's2', label: 'Preparation start → ready for collection', short: 'Start → ready', kind: 'mixed', closedMetric: 'avg_preparation', closedSegment: 'valid_pairs', overlap: false, kindNote: 'Active work, plus a hand-off wait between “preparation completed” and “ready” — separated only for orders that have the preparation-completed event.' },
  { id: 's3', label: 'Ready for collection → delivered', short: 'Ready → delivered', kind: 'waiting', closedMetric: 'avg_delivery', closedSegment: 'valid_pairs', overlap: false, kindNote: 'Waiting for the customer; split at the handover event only for orders that have one.' },
  { id: 's4', label: 'Delivery → internal verification', short: 'Delivery → verification', kind: 'waiting', closedMetric: 'avg_verification', closedSegment: 'valid_pairs', overlap: true, kindNote: 'Waiting for Sales Operations. Overlaps with payment confirmation.' },
  { id: 's5', label: 'Delivery → payment confirmation', short: 'Delivery → payment', kind: 'waiting', closedMetric: 'avg_payment', closedSegment: 'valid_pairs', overlap: true, kindNote: 'Waiting for Finance. Overlaps with verification.' },
];
const SUBS = [['prep_active', 'ee_prep_active'], ['prep_lag', 'ee_prep_lag'], ['ready_handover', 'ee_ready_handover'], ['handover_delivery', 'ee_handover_delivery']] as const;
/** kpi_stats specs: completed durations (c*), open-stage ages (o*), matched cohort (k*), sub-intervals. */
export const EE_STAT_SPECS = [
  ...E_STAGES.map((s, i) => ({ key: `c${i + 1}`, metric: s.closedMetric, segment: s.closedSegment })), ...E_STAGES.map((s, i) => ({ key: `o${i + 1}`, metric: 'ee_open', segment: s.id })),
  ...E_STAGES.map((s, i) => ({ key: `k${i + 1}`, metric: 'ee_cohort', segment: s.id })), ...['cycle', 'post', 'post_ver', 'post_pay', 'post_tie'].map((k) => ({ key: `k_${k}`, metric: 'ee_cohort', segment: k })),
  ...SUBS.map(([key, metric]) => ({ key, metric, segment: 'valid_pairs' })),
];
/** Below this many matched orders a comparison between stages is flagged as low evidence. */
export const MIN_COHORT = 5;

export interface Dur { n: number; min: string; avg: string; median: string; max: string; avgSeconds: number | null; sum: number | null }
const toDur = (s: Stat | undefined | null): Dur => { const has = !!s && s.measured > 0; return { n: s?.measured ?? 0, min: has ? dur(num(s!.min)) : 'N/A', avg: has ? dur(num(s!.avg)) : 'N/A', median: has ? dur(num(s!.median)) : 'N/A', max: has ? dur(num(s!.max)) : 'N/A', avgSeconds: has ? num(s!.avg) : null, sum: has ? num(s!.sum) : null }; };
export interface StageRow {
  stage: EStage; completed: Dur; excluded: { label: string; n: number; metric: string; segment: string }[];
  pending: { n: number; meanAge: string; oldest: string };
  target: { available: boolean; within: number; outside: number; pctWithin: number | null; withTargetOpen: number; delayed: number | null };
  meanWait: { text: string; note: string };
  cohort: Dur; shareOfCycle: number | null;
}
export interface Attribution { label: string; seconds: number | null; share: number | null; orders: number; metric: string; segment: string }
export interface EfficiencyModel {
  stages: StageRow[]; cohortN: number; cohortExcluded: number; lowEvidence: boolean; cycle: Dur; post: Dur; attribution: Attribution[]; attributionSum: number | null;
  longest: { labels: string[]; text: string; tie: boolean } | null; longestPath: { labels: string[]; text: string } | null; overlapNote: string; slaAny: boolean; failed: boolean;
}
export function buildEfficiency(seg: SegmentsPayload | null, st: StatsPayload | null): EfficiencyModel {
  const z = (m: string, s: string) => segN(seg, m, s) ?? 0; const sub = (k: string) => toDur(st?.[k]);
  const cycle = toDur(st?.k_cycle), post = toDur(st?.k_post); const cycleSum = cycle.sum;
  const stages: StageRow[] = E_STAGES.map((s, i) => {
    const n = i + 1; const completed = toDur(st?.[`c${n}`]); const open = st?.[`o${n}`]; const within = z('ee_within', s.id), outside = z('ee_outside', s.id), openT = z('ee_target', s.id); const pend = z('ee_open', s.id);
    const available = within + outside + openT > 0; const k = toDur(st?.[`k${n}`]);
    const pa = sub('prep_active'), pl = sub('prep_lag'), rh = sub('ready_handover'), hd = sub('handover_delivery');
    const meanWait = s.id === 's2' ? (pl.n ? { text: pl.avg, note: `hand-off wait “completed → ready” (n=${pl.n}); active work “start → completed” ${pa.avg} (n=${pa.n})` } : { text: 'N/A', note: 'not separable: no preparation-completed event recorded for the orders measured' })
      : s.id === 's3' ? { text: completed.avg, note: rh.n ? `of which “ready → handover” ${rh.avg} (n=${rh.n}), “handover → delivery recorded” ${hd.avg} (n=${hd.n})` : 'waiting for the customer; no handover events to split it' }
      : { text: completed.avg, note: 'waiting time' };
    return { stage: s, completed, excluded: [{ label: 'a time is missing', n: z(s.closedMetric, 'missing'), metric: s.closedMetric, segment: 'missing' }, { label: 'out of order', n: z(s.closedMetric, 'invalid_pairs'), metric: s.closedMetric, segment: 'invalid_pairs' }].filter((e) => e.n > 0),
      pending: { n: pend, meanAge: open && open.measured > 0 ? dur(num(open.avg)) : '—', oldest: open && open.measured > 0 ? dur(num(open.max)) : '—' },
      target: { available, within, outside, pctWithin: within + outside > 0 ? (within / (within + outside)) * 100 : null, withTargetOpen: openT, delayed: available ? z('ee_delayed', s.id) : null },
      meanWait, cohort: k, shareOfCycle: k.sum !== null && cycleSum ? (k.sum / cycleSum) * 100 : null };
  });
  const sh = (k: string) => { const d = toDur(st?.[k]); return { d, share: d.sum !== null && cycleSum ? (d.sum / cycleSum) * 100 : null }; };
  const att: Attribution[] = [['s1', 'Receipt → start'], ['s2', 'Start → ready'], ['s3', 'Ready → delivered']].map(([id, label]) => { const i = Number(id[1]); const s = sh(`k${i}`); return { label, seconds: s.d.sum, share: s.share, orders: s.d.n, metric: 'ee_cohort', segment: id }; });
  for (const [k, label] of [['post_ver', 'After delivery, waiting on verification (finished last)'], ['post_pay', 'After delivery, waiting on payment (finished last)'], ['post_tie', 'After delivery, both finished together']] as const) { const s = sh(`k_${k}`); att.push({ label, seconds: s.d.sum, share: s.share, orders: s.d.n, metric: 'ee_cohort', segment: k }); }
  const withMean = stages.filter((s) => s.cohort.avgSeconds !== null); let longest: EfficiencyModel['longest'] = null;
  if (withMean.length) { const top = Math.max(...withMean.map((s) => s.cohort.avgSeconds!)); const ties = withMean.filter((s) => Math.abs(s.cohort.avgSeconds! - top) < 1); longest = { labels: ties.map((s) => s.stage.short), tie: ties.length > 1, text: dur(top) }; }
  const path = [['Receipt → start', st?.k1], ['Start → ready', st?.k2], ['Ready → delivered', st?.k3], ['Delivery → completion (verification and payment together)', st?.k_post]].filter(([, s]) => (s as Stat | undefined)?.measured) as [string, Stat][];
  let longestPath: EfficiencyModel['longestPath'] = null; if (path.length) { const top = Math.max(...path.map(([, s]) => num(s.avg)!)); longestPath = { labels: path.filter(([, s]) => Math.abs(num(s.avg)! - top) < 1).map(([l]) => l), text: dur(top) }; }
  const cohortN = st?.k_cycle?.measured ?? 0;
  return { stages, cohortN, cohortExcluded: z('ee_cohort', 'excluded'), lowEvidence: cohortN > 0 && cohortN < MIN_COHORT, cycle, post, attribution: att, attributionSum: att.every((a) => a.share !== null) || att.some((a) => a.share !== null) ? att.reduce((a, x) => a + (x.share ?? 0), 0) : null,
    longest, longestPath, overlapNote: 'Verification and payment confirmation both start at delivery and run at the same time. Their elapsed times are shown separately and must not be added: the time from delivery to completion is the longer of the two.', slaAny: stages.some((s) => s.target.available), failed: seg === null };
}
