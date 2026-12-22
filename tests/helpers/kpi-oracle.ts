/** An INDEPENDENT implementation of the KPI definitions, written against fixture descriptions (not against the database or the SQL).
 *  It replays each order's events in sequence as a small state machine, whereas the SQL looks events up with "latest valid" queries — two different
 *  ways of getting to the same truth. Tests compare the sets of contributing orders and the measured values, metric by metric and segment by segment. */
export interface FxEvent { type: string; eff: string; rec?: string; corrects?: number; dept?: string | null }
export interface FxOrder { key: string; received: string; created?: string; submitted?: string; expected?: string | null; rep: 'a' | 'b'; dept?: 'wh' | 'fin' | null; events: FxEvent[]; amount?: number | null; currency?: string;
  /** payment confirmation records, each tied to one of this order's events by index (the record's time is that event's recorded time) */ confirmations?: { event: number; amount?: number | null; currency?: string | null }[];
  /** receipts ledger rows (public.payments); `reverses` is the index of the receipt row a reversal row cancels */ ledger?: { kind: 'receipt' | 'reversal'; amount: number; currency: string; at: string; reverses?: number }[] }
export interface OracleFilters { rep?: 'a' | 'b'; dept?: 'wh' | 'fin'; warehouse?: string; delivery?: string; verification?: string; payment?: string; basis?: string; include_cancelled?: boolean }
type Milestones = { reg: number | null; whr: number | null; ps: number | null; pd: number | null; ready: number | null; hand: number | null; del: number | null; ver: number | null; paid: number | null; canc: number | null };
const ms = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);

export function milestonesAt(o: FxOrder, cutoff: number): Milestones {
  const st: Milestones = { reg: null, whr: null, ps: null, pd: null, ready: null, hand: null, del: null, ver: null, paid: null, canc: null };
  const replaced = new Set(o.events.filter((e) => e.corrects !== undefined).map((e) => e.corrects!));
  o.events.forEach((e, i) => {
    if (replaced.has(i)) return;                                           // superseded by an authorised correction
    const eff = ms(e.eff), rec = ms(e.rec ?? e.eff);
    switch (e.type) {
      case 'order_registered': if (eff < cutoff) st.reg = eff; break;
      case 'warehouse_received': if (eff < cutoff) st.whr = eff; break;
      case 'preparation_started': if (eff < cutoff) st.ps = eff; break;
      case 'preparation_completed': if (eff < cutoff) st.pd = eff; break;
      case 'ready_for_collection': if (eff < cutoff) st.ready = eff; break;
      case 'customer_handover': if (eff < cutoff) st.hand = eff; break;
      case 'delivery_recorded': if (eff < cutoff) st.del = eff; break;
      case 'delivery_verified': if (rec < cutoff) st.ver = rec; break;
      case 'payment_confirmed': if (rec < cutoff) st.paid = rec; break;
      case 'delivery_verification_reversed': if (rec < cutoff) st.ver = null; break;
      case 'payment_reversed': if (rec < cutoff) st.paid = null; break;
      case 'delivery_reversed': if (rec < cutoff) { st.del = null; st.hand = null; st.ver = null; st.paid = null; } break;
      case 'order_cancelled': if (eff < cutoff) st.canc = eff; break;
      case 'order_uncancelled': if (eff < cutoff) st.canc = null; break;
    }
  });
  return st;
}

export type Sets = Map<string, Map<string, number | null>>;   // "metric|segment" -> order key -> value (seconds) or null
export function oracleSets(orders: FxOrder[], range: { from: string; to: string }, mode: 'asof' | 'current', f: OracleFilters = {}, now = Date.now()): Sets {
  const from = Date.parse(range.from), to = Date.parse(range.to);
  const cutoff = mode === 'current' ? Infinity : to; const clock = mode === 'current' ? now : to;
  const out: Sets = new Map(); const add = (m: string, s: string, key: string, v: number | null = null) => { const k = `${m}|${s}`; if (!out.has(k)) out.set(k, new Map()); out.get(k)!.set(key, v); };
  const sec = (a: number, b: number) => (b - a) / 1000;
  for (const o of orders) {
    const created = ms(o.created ?? o.received); if (!(created < cutoff)) continue;
    const m = milestonesAt(o, cutoff); const received = ms(o.received); const expected = o.expected ? ms(o.expected) : null;
    const b = f.basis === 'created_at' ? created : received;
    const completed = m.del !== null && m.ver !== null && m.paid !== null ? Math.max(m.del, m.ver, m.paid) : null;
    if (m.canc !== null && !f.include_cancelled) continue;
    const wh = m.ready !== null ? 'Ready for Collection' : m.ps !== null ? 'Preparing' : m.whr !== null ? 'Pending Preparation' : null;
    if (f.rep && o.rep !== f.rep) continue; if (f.dept && (o.dept ?? null) !== f.dept) continue; if (f.warehouse && wh !== f.warehouse) continue;
    if (f.delivery && (f.delivery === 'delivered') !== (m.del !== null)) continue; if (f.verification && (f.verification === 'confirmed') !== (m.ver !== null)) continue; if (f.payment && (f.payment === 'confirmed') !== (m.paid !== null)) continue;
    const inR = (t: number | null) => t !== null && t >= from && t < to; const k = o.key;
    if (inR(b)) { add('received', 'orders', k); if (m.canc !== null) add('received', 'cancelled', k); add('delivery_completion', 'denominator', k); if (m.del !== null) add('delivery_completion', 'numerator', k); else add('delivery_completion', 'not_delivered', k); }
    if (inR(m.del)) {
      add('delivered', 'orders', k);
      add('delivery_confirmation', 'denominator', k); if (m.ver !== null) add('delivery_confirmation', 'numerator', k); else add('delivery_confirmation', 'pending_confirmation', k);
      add('payment_confirmation', 'denominator', k); if (m.paid !== null) add('payment_confirmation', 'numerator', k); else add('payment_confirmation', 'pending_payment', k);
      if (expected === null) add('on_time_delivery', 'excluded_no_deadline', k);
      else { add('on_time_delivery', 'denominator', k); if (m.del! <= expected) add('on_time_delivery', 'numerator', k, sec(m.del!, expected)); else { add('on_time_delivery', 'late', k, sec(expected, m.del!)); add('completed_late', 'orders', k); add('completed_late', 'late_deadline', k, sec(expected, m.del!)); } }
      const seg = m.ready === null ? 'missing' : m.del! < m.ready ? 'invalid_pairs' : 'valid_pairs'; add('avg_delivery', seg, k, seg === 'valid_pairs' ? sec(m.ready!, m.del!) : null);
    }
    if (b < to && completed === null && m.canc === null) add('pending', 'orders', k);
    if (inR(completed)) {
      add('completed', 'orders', k);
      const cyc = completed! < b ? 'invalid_pairs' : 'valid_pairs'; add('avg_cycle', cyc, k, cyc === 'valid_pairs' ? sec(b, completed!) : null);
      const full = m.whr !== null && m.ps !== null && m.ready !== null && m.ready >= m.ps && m.ps >= m.whr && m.del! >= m.ready;
      add('avg_processing', full ? 'valid_pairs' : 'insufficient_evidence', k, full ? sec(m.ps!, m.ready!) : null);
      add('avg_waiting', full ? 'valid_pairs' : 'insufficient_evidence', k, full ? sec(m.whr!, m.ps!) + sec(m.ready!, m.del!) + sec(m.del!, completed!) : null);
    }
    if (inR(m.ready)) { const seg = m.ps === null ? 'missing' : m.ready! < m.ps ? 'invalid_pairs' : 'valid_pairs'; add('avg_preparation', seg, k, seg === 'valid_pairs' ? sec(m.ps!, m.ready!) : null); }
    if (inR(m.ver)) { const seg = m.del === null ? 'missing' : m.ver! < m.del ? 'invalid_pairs' : 'valid_pairs'; add('avg_verification', seg, k, seg === 'valid_pairs' ? sec(m.del!, m.ver!) : null); }
    if (inR(m.paid)) { const seg = m.del === null ? 'missing' : m.paid! < m.del ? 'invalid_pairs' : 'valid_pairs'; add('avg_payment', seg, k, seg === 'valid_pairs' ? sec(m.del!, m.paid!) : null); }
    if (b < to && completed === null && m.canc === null && expected !== null && expected < clock && m.del === null) { add('delayed', 'orders', k, null); add('delayed', 'past_deadline', k, sec(expected, clock)); }
  }
  return out;
}

/** Deterministic pseudo-random generator so a failing seed can be replayed. */
export function rng(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const iso = (t: number) => new Date(t).toISOString(); const H = 3600_000, D = 24 * H;

/** Random but realistic fixtures: late/missing/duplicated/reversed/corrected/cancelled events spread across period boundaries. */
export function randomFixtures(seed: number, n: number): FxOrder[] {
  const r = rng(seed); const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)]; const orders: FxOrder[] = [];
  const base = Date.parse('2025-12-20T00:00:00Z');
  for (let i = 0; i < n; i++) {
    const received = base + Math.floor(r() * 50 * D); const created = received + Math.floor(r() * 3 * H);
    const o: FxOrder = { key: `o${seed}-${i}`, received: iso(received), created: iso(created), expected: r() < 0.25 ? null : iso(received + (1 + Math.floor(r() * 6)) * D), rep: r() < 0.5 ? 'a' : 'b', dept: pick(['wh', 'fin', null]), events: [] };
    let t = created; const step = () => { t += Math.floor(r() * 30 * H) + 60_000; return t; }; const ev = (type: string, at = t, lag = 0) => { o.events.push({ type, eff: iso(at), rec: iso(at + lag) }); };
    if (r() < 0.9) ev('order_registered', step());
    if (r() < 0.85) ev('warehouse_received', step());
    if (r() < 0.8) ev('preparation_started', step());
    if (r() < 0.6) ev('preparation_completed', step());
    if (r() < 0.75) ev('ready_for_collection', step());
    if (r() < 0.5) ev('customer_handover', step());
    if (r() < 0.7) {
      const dAt = step(); ev('delivery_recorded', dAt, r() < 0.2 ? 2 * D : 0);
      if (r() < 0.12) ev('delivery_recorded', step());                                   // repeated stage event
      if (r() < 0.7) { const v = step(); ev('delivery_verified', v); if (r() < 0.2) ev('delivery_verification_reversed', step()); if (r() < 0.4) ev('delivery_verified', step()); }
      if (r() < 0.6) { const p = step(); ev('payment_confirmed', p); if (r() < 0.2) ev('payment_reversed', step()); if (r() < 0.4) ev('payment_confirmed', step()); }
      if (r() < 0.1) { ev('delivery_reversed', step()); if (r() < 0.7) ev('delivery_recorded', step()); }
      if (r() < 0.08) { const idx = o.events.findIndex((e) => e.type === 'delivery_recorded'); o.events.push({ type: 'correction_applied', eff: iso(step()), corrects: idx }); ev('delivery_recorded', dAt + (r() < 0.5 ? -6 * H : 30 * H)); }
    }
    if (r() < 0.1) { ev('order_cancelled', step()); if (r() < 0.3) ev('order_uncancelled', step()); }
    orders.push(o);
  }
  return orders;
}

/** Oracle for the dashboard extensions (migration 15), again replayed from fixture descriptions. */
export function oracleExtSets(orders: FxOrder[], range: { from: string; to: string }, mode: 'asof' | 'current', f: OracleFilters = {}, now = Date.now()): Sets {
  const from = Date.parse(range.from), to = Date.parse(range.to); const cutoff = mode === 'current' ? Infinity : to; const clock = mode === 'current' ? now : to;
  const out: Sets = new Map(); const add = (m: string, s: string, key: string) => { const k = `${m}|${s}`; if (!out.has(k)) out.set(k, new Map()); out.get(k)!.set(key, null); };
  for (const o of orders) {
    const created = ms(o.created ?? o.received); if (!(created < cutoff)) continue;
    const m = milestonesAt(o, cutoff); const received = ms(o.received); const expected = o.expected ? ms(o.expected) : null; const b = f.basis === 'created_at' ? created : received;
    const wh = m.ready !== null ? 'Ready for Collection' : m.ps !== null ? 'Preparing' : m.whr !== null ? 'Pending Preparation' : null;
    if (f.rep && o.rep !== f.rep) continue; if (f.dept && (o.dept ?? null) !== f.dept) continue; if (f.warehouse && wh !== f.warehouse) continue;
    if (f.delivery && (f.delivery === 'delivered') !== (m.del !== null)) continue; if (f.verification && (f.verification === 'confirmed') !== (m.ver !== null)) continue; if (f.payment && (f.payment === 'confirmed') !== (m.paid !== null)) continue;
    const inR = (t: number | null) => t !== null && t >= from && t < to; const k = o.key;
    if (inR(m.canc)) add('cancelled', 'orders', k);
    if (m.canc !== null) continue;
    const completed = m.del !== null && m.ver !== null && m.paid !== null ? Math.max(m.del, m.ver, m.paid) : null;
    if (inR(m.ver)) add('verification_events', 'confirmed', k); if (inR(m.paid)) add('payment_events', 'confirmed', k);
    if (inR(b)) { add('trend_delivery_rate', 'denominator', k); if (m.del !== null) add('trend_delivery_rate', 'numerator', k); }
    if (inR(m.del)) { add('trend_payment_rate', 'denominator', k); if (m.paid !== null) add('trend_payment_rate', 'numerator', k); }
    if (b < to && completed === null) {
      if (m.whr !== null && m.ready === null && m.del === null) add('ops', 'in_warehouse', k);
      if (m.ready !== null && m.del === null) add('ops', 'ready_for_collection', k);
      if (m.ready !== null && m.hand === null && m.del === null) add('ops', 'waiting_collection', k);
      if (m.del !== null && m.ver === null) add('ops', 'delivered_unverified', k);
      if (m.del !== null && m.paid === null) add('ops', 'delivered_awaiting_payment', k);
      if (expected !== null && expected < clock && m.del === null) add('ops', `delayed_dept:${o.dept === 'wh' ? 'warehouse' : o.dept === 'fin' ? 'finance' : 'unassigned'}`, k);
    }
  }
  return out;
}
export function deliveredAt(o: FxOrder, cutoff: number): number | null { return milestonesAt(o, cutoff).del; }
/** Africa/Cairo calendar bucket (YYYY-MM-DD) computed with Intl, independently of the SQL date arithmetic. */
export function cairoBucket(t: number, grain: 'day' | 'week' | 'month'): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(new Date(t)).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  const d = Date.UTC(+p.year, +p.month - 1, +p.day); if (grain === 'day') return new Date(d).toISOString().slice(0, 10);
  if (grain === 'month') return `${p.year}-${p.month}-01`;
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(String(p.weekday)); return new Date(d - dow * 86400000).toISOString().slice(0, 10);
}

/** Oracle for the Sales analytics sets (migration 16): submitted (all, incl. later cancelled), order value (non-cancelled; value = amount), submission -> warehouse receipt. */
export function oracleSalesSets(orders: FxOrder[], range: { from: string; to: string }, mode: 'asof' | 'current', f: OracleFilters = {}): Sets {
  const from = Date.parse(range.from), to = Date.parse(range.to); const cutoff = mode === 'current' ? Infinity : to;
  const out: Sets = new Map(); const add = (m: string, sg: string, key: string, v: number | null = null) => { const k = `${m}|${sg}`; if (!out.has(k)) out.set(k, new Map()); out.get(k)!.set(key, v); };
  for (const o of orders) {
    const created = ms(o.created ?? o.received); if (!(created < cutoff)) continue; const m = milestonesAt(o, cutoff); const sub = ms(o.submitted ?? o.created ?? o.received);
    const wh = m.ready !== null ? 'Ready for Collection' : m.ps !== null ? 'Preparing' : m.whr !== null ? 'Pending Preparation' : null;
    if (f.rep && o.rep !== f.rep) continue; if (f.dept && (o.dept ?? null) !== f.dept) continue; if (f.warehouse && wh !== f.warehouse) continue;
    if (f.delivery && (f.delivery === 'delivered') !== (m.del !== null)) continue; if (f.verification && (f.verification === 'confirmed') !== (m.ver !== null)) continue; if (f.payment && (f.payment === 'confirmed') !== (m.paid !== null)) continue;
    const inR = (t: number | null) => t !== null && t >= from && t < to;
    if (inR(sub)) add('submitted', 'orders', o.key);
    if (m.canc !== null) continue;
    if (inR(sub)) { if (o.amount !== undefined && o.amount !== null) add('order_value', 'recorded', o.key, o.amount); else add('order_value', 'missing', o.key); }
    if (inR(m.whr)) { if (m.whr! < sub) add('sub_to_wh', 'invalid_pairs', o.key); else add('sub_to_wh', 'valid_pairs', o.key, (m.whr! - sub) / 1000); }
  }
  return out;
}

/** Oracle for the warehouse sets (migration 17), replayed from fixture descriptions. Values are seconds (null for sets without a value). */
export function oracleWhSets(orders: FxOrder[], range: { from: string; to: string }, mode: 'asof' | 'current', f: OracleFilters = {}, now = Date.now()): Sets {
  const from = Date.parse(range.from), to = Date.parse(range.to); const cutoff = mode === 'current' ? Infinity : to; const clock = mode === 'current' ? now : to;
  const out: Sets = new Map(); const add = (m: string, sg: string, key: string, v: number | null = null) => { const k = `${m}|${sg}`; if (!out.has(k)) out.set(k, new Map()); out.get(k)!.set(key, v); };
  const sec = (a: number, b: number) => (b - a) / 1000;
  for (const o of orders) {
    const created = ms(o.created ?? o.received); if (!(created < cutoff)) continue; const m = milestonesAt(o, cutoff); const expected = o.expected ? ms(o.expected) : null;
    const wh = m.ready !== null ? 'Ready for Collection' : m.ps !== null ? 'Preparing' : m.whr !== null ? 'Pending Preparation' : null;
    if (f.rep && o.rep !== f.rep) continue; if (f.dept && (o.dept ?? null) !== f.dept) continue; if (f.warehouse && wh !== f.warehouse) continue;
    if (f.delivery && (f.delivery === 'delivered') !== (m.del !== null)) continue; if (f.verification && (f.verification === 'confirmed') !== (m.ver !== null)) continue; if (f.payment && (f.payment === 'confirmed') !== (m.paid !== null)) continue;
    if (m.canc !== null) continue; const inR = (t: number | null) => t !== null && t >= from && t < to; const k = o.key;
    if (inR(m.whr)) { add('wh_received', 'orders', k); add('wh_completion', 'denominator', k); if (m.ready !== null) add('wh_completion', 'numerator', k);
      if (m.reg === null) add('wh_receipt', 'missing', k); else if (m.whr! < m.reg) add('wh_receipt', 'invalid_pairs', k); else add('wh_receipt', 'valid_pairs', k, sec(m.reg, m.whr!)); }
    if (inR(m.ready)) add('wh_ready', 'orders', k);
    if (inR(m.ps)) { if (m.whr === null) add('wh_wait', 'missing', k); else if (m.ps! < m.whr) add('wh_wait', 'invalid_pairs', k); else add('wh_wait', 'valid_pairs', k, sec(m.whr, m.ps!)); }
    if (m.del === null && (m.ready !== null || m.ps !== null || m.whr !== null || m.reg !== null)) {
      const stage = m.ready !== null ? 'awaiting_collection' : m.ps !== null ? 'preparing' : m.whr !== null ? 'awaiting_start' : 'awaiting_receipt'; const entered = (m.ready ?? m.ps ?? m.whr ?? m.reg)!;
      if (entered < to) { add('wh_open', stage, k, clock >= entered ? sec(entered, clock) : null);
        if (expected !== null && expected < clock) { const v = sec(expected, clock); add('wh_delayed', 'orders', k, v); add('wh_delayed', `in:${stage}`, k, v); } }
    }
  }
  return out;
}
/** Warehouse-heavy random fixtures: skipped steps (missing endpoints), repeated stage events whose later record carries an EARLIER time, steps recorded out of order, late and overdue deliveries. */
export function warehouseFixtures(seed: number, n: number): FxOrder[] {
  const r = rng(seed); const orders: FxOrder[] = []; const base = Date.parse('2025-12-20T00:00:00Z');
  for (let i = 0; i < n; i++) {
    const received = base + Math.floor(r() * 45 * D); const created = received + Math.floor(r() * 2 * H);
    const o: FxOrder = { key: `w${seed}-${i}`, received: iso(received), created: iso(created), expected: r() < 0.2 ? null : iso(received + (1 + Math.floor(r() * 5)) * D), rep: r() < 0.5 ? 'a' : 'b', dept: r() < 0.5 ? 'wh' : null, events: [] };
    let t = created; const step = () => { t += Math.floor(r() * 20 * H) + 60_000; return t; }; const ev = (type: string, at: number) => o.events.push({ type, eff: iso(at), rec: iso(at) });
    if (r() < 0.92) ev('order_registered', step());
    if (r() < 0.85) { const at = step(); ev('warehouse_received', at); if (r() < 0.15) ev('warehouse_received', at - Math.floor(r() * 5 * H)); }   // repeated: the LATER record wins, even with an earlier time
    if (r() < 0.8) { const at = step(); ev('preparation_started', at); if (r() < 0.12) ev('preparation_started', at + Math.floor(r() * 3 * H)); }
    if (r() < 0.6) ev('preparation_completed', step());
    if (r() < 0.75) { const at = r() < 0.1 ? t - Math.floor(r() * 30 * H) : step(); ev('ready_for_collection', at); }                 // sometimes ready BEFORE it started
    if (r() < 0.5) ev('customer_handover', step());
    if (r() < 0.65) { const at = step(); ev('delivery_recorded', at); if (r() < 0.12) ev('delivery_reversed', step()); if (r() < 0.2) ev('delivery_recorded', step());
      if (r() < 0.7) ev('delivery_verified', step()); if (r() < 0.5) ev('payment_confirmed', step()); }
    if (r() < 0.06) ev('order_cancelled', step());
    orders.push(o);
  }
  return orders;
}
/** Summary statistics of a values map exactly as the SQL defines them (median = linear interpolation, percentile_cont(0.5)). */
export function statsOf(values: Iterable<number | null>) {
  const v = [...values].filter((x): x is number => x !== null).sort((a, b) => a - b); if (!v.length) return { measured: 0, min: null, avg: null, median: null, max: null } as const;
  const mid = (v.length - 1) / 2; const lo = Math.floor(mid), hi = Math.ceil(mid);
  return { measured: v.length, min: v[0], avg: v.reduce((a, b) => a + b, 0) / v.length, median: v[lo] + (v[hi] - v[lo]) * (mid - lo), max: v[v.length - 1] };
}

export interface FinOut { sets: Sets; money: { orderValue: Map<string, { total: number; n: number }>; receipts: Map<string, { total: number; n: number }>; pending: Map<string, { total: number; n: number }>; balance: Map<string, { total: number; n: number }>; ledger: Map<string, { total: number; n: number }> } }
/** Oracle for the finance sets and money totals (migration 18), replayed from fixture descriptions: in-force record = latest confirmed record before the cutoff, only while the order is paid as of the cutoff. */
export function oracleFin(orders: FxOrder[], range: { from: string; to: string }, mode: 'asof' | 'current', f: OracleFilters = {}, now = Date.now()): FinOut {
  const from = Date.parse(range.from), to = Date.parse(range.to); const cutoff = mode === 'current' ? Infinity : to; const clock = mode === 'current' ? now : to;
  const sets: Sets = new Map(); const add = (m: string, sg: string, key: string, v: number | null = null) => { const k = `${m}|${sg}`; if (!sets.has(k)) sets.set(k, new Map()); sets.get(k)!.set(key, v); };
  const money = { orderValue: new Map(), receipts: new Map(), pending: new Map(), balance: new Map(), ledger: new Map() } as FinOut['money'];
  const bump = (m: Map<string, { total: number; n: number }>, ccy: string, amt: number) => { const e = m.get(ccy) ?? { total: 0, n: 0 }; e.total += amt; e.n++; m.set(ccy, e); };
  for (const o of orders) {
    const created = ms(o.created ?? o.received); if (!(created < cutoff)) continue; const m = milestonesAt(o, cutoff); const occy = o.currency ?? 'EGP'; const oamt = o.amount === undefined ? null : o.amount;
    const wh = m.ready !== null ? 'Ready for Collection' : m.ps !== null ? 'Preparing' : m.whr !== null ? 'Pending Preparation' : null;
    if (f.rep && o.rep !== f.rep) continue; if (f.dept && (o.dept ?? null) !== f.dept) continue; if (f.warehouse && wh !== f.warehouse) continue;
    if (f.delivery && (f.delivery === 'delivered') !== (m.del !== null)) continue; if (f.verification && (f.verification === 'confirmed') !== (m.ver !== null)) continue; if (f.payment && (f.payment === 'confirmed') !== (m.paid !== null)) continue;
    if (m.canc !== null) continue; const inR = (t: number | null) => t !== null && t >= from && t < to; const k = o.key;
    // in-force confirmation record
    let rec: { amount: number | null; ccy: string | null } | null = null;
    if (m.paid !== null) { let best = -1; let bestAt = -Infinity; (o.confirmations ?? []).forEach((c, i) => { const e = o.events[c.event]; if (e.type !== 'payment_confirmed') return; const at = ms(e.rec ?? e.eff); if (at < cutoff && at >= bestAt) { best = i; bestAt = at; } }); if (best >= 0) { const c = o.confirmations![best]; rec = { amount: c.amount ?? null, ccy: c.amount === null || c.amount === undefined ? null : (c.currency ?? occy) }; } }
    const reversedNow = m.paid === null && o.events.some((e) => e.type === 'payment_reversed' && ms(e.rec ?? e.eff) < cutoff);
    let net = 0, other = false; for (const l of o.ledger ?? []) { if (!(ms(l.at) < cutoff)) continue; if (l.currency === occy) net += l.kind === 'receipt' ? l.amount : -l.amount; else other = true; }
    if (inR(m.del)) {
      add('fin_status', m.paid !== null ? 'confirmed' : reversedNow ? 'reversed' : m.ver !== null ? 'pending_verified' : 'pending_unverified', k);
      if (oamt === null) add('fin_value', 'missing', k); else { add('fin_value', 'recorded', k, oamt); bump(money.orderValue, occy, oamt); }
    }
    if (inR(m.paid)) {
      add('fin_confirmed', 'orders', k); add('fin_confirmed', m.ver === null ? 'verification_pending' : 'verification_confirmed', k);
      if (rec?.amount === null || rec === null) add('fin_receipt', 'missing', k); else { add('fin_receipt', 'recorded', k, rec.amount); bump(money.receipts, rec.ccy!, rec.amount); if (rec.ccy !== occy) add('fin_receipt', 'currency_mismatch', k, rec.amount); else if (oamt !== null && rec.amount !== oamt) add('fin_receipt', 'variance', k, rec.amount - oamt); }
    }
    if (m.del !== null && m.paid === null) {
      const age = clock >= m.del ? (clock - m.del) / 1000 : null; add('fin_pending', 'orders', k, age); add('fin_pending', m.ver === null ? 'verification_pending' : 'verification_confirmed', k, age);
      if (oamt !== null) bump(money.pending, occy, oamt);
      if (oamt === null) add('fin_balance', 'missing', k); else if (other || net < 0) add('fin_balance', 'unsupported', k); else { const bal = Math.max(oamt - net, 0); add('fin_balance', 'recorded', k, bal); bump(money.balance, occy, bal); if (net > oamt) add('fin_balance', 'overpaid', k, net - oamt); }
    }
    if ((o.ledger ?? []).some((l) => ms(l.at) >= from && ms(l.at) < to && ms(l.at) < cutoff)) { add('fin_ledger', 'orders', k); const per = new Map<string, number>(); for (const l of o.ledger!) if (ms(l.at) >= from && ms(l.at) < to && ms(l.at) < cutoff) per.set(l.currency, (per.get(l.currency) ?? 0) + (l.kind === 'receipt' ? l.amount : -l.amount)); for (const [ccy, v] of per) { const e = money.ledger.get(ccy) ?? { total: 0, n: 0 }; e.total += v; e.n++; money.ledger.set(ccy, e); } }
  }
  return { sets, money };
}
/** Adds amounts, confirmation records and ledger rows to fixtures: some order amounts missing, a genuine zero, mixed currencies, records with and without amounts, partial receipts and reversals. */
export function withFinance(orders: FxOrder[], seed: number): FxOrder[] {
  const r = rng(seed); return orders.map((o, i) => {
    const out: FxOrder = { ...o, amount: i % 7 === 0 ? null : i % 11 === 0 ? 0 : 100 + Math.floor(r() * 900), currency: i % 5 === 0 ? 'USD' : 'EGP' };
    out.confirmations = o.events.flatMap((e, idx) => (e.type === 'payment_confirmed' ? [{ event: idx, amount: r() < 0.2 ? null : r() < 0.1 ? 0 : r() < 0.5 ? out.amount : 50 + Math.floor(r() * 800), currency: r() < 0.1 ? (out.currency === 'USD' ? 'EGP' : 'USD') : out.currency }] : []));
    out.confirmations = out.confirmations.map((c) => ({ ...c, currency: c.amount === null ? null : c.currency }));
    const led: NonNullable<FxOrder['ledger']> = []; if (r() < 0.35) { const base = Date.parse(o.received); const n = 1 + Math.floor(r() * 3); for (let j = 0; j < n; j++) led.push({ kind: 'receipt', amount: 20 + Math.floor(r() * 300), currency: r() < 0.1 ? (out.currency === 'USD' ? 'EGP' : 'USD') : (out.currency ?? 'EGP'), at: iso(base + Math.floor((5 + r() * 40) * D)) }); if (r() < 0.3) led.push({ kind: 'reversal', amount: led[0].amount, currency: led[0].currency, at: iso(Date.parse(led[0].at) + Math.floor(r() * 5 * D)), reverses: 0 }); }
    out.ledger = led; return out;
  });
}

/** Oracle for the end-to-end efficiency sets (migration 19, without SLA snapshots), replayed from fixture descriptions. */
export function oracleEe(orders: FxOrder[], range: { from: string; to: string }, mode: 'asof' | 'current', f: OracleFilters = {}, now = Date.now()): Sets {
  const from = Date.parse(range.from), to = Date.parse(range.to); const cutoff = mode === 'current' ? Infinity : to; const clock = mode === 'current' ? now : to;
  const out: Sets = new Map(); const add = (m: string, sg: string, key: string, v: number | null = null) => { const k = `${m}|${sg}`; if (!out.has(k)) out.set(k, new Map()); out.get(k)!.set(key, v); };
  const sec = (a: number, b: number) => (b - a) / 1000;
  for (const o of orders) {
    const created = ms(o.created ?? o.received); if (!(created < cutoff)) continue; const m = milestonesAt(o, cutoff);
    const wh = m.ready !== null ? 'Ready for Collection' : m.ps !== null ? 'Preparing' : m.whr !== null ? 'Pending Preparation' : null;
    if (f.rep && o.rep !== f.rep) continue; if (f.dept && (o.dept ?? null) !== f.dept) continue; if (f.warehouse && wh !== f.warehouse) continue;
    if (f.delivery && (f.delivery === 'delivered') !== (m.del !== null)) continue; if (f.verification && (f.verification === 'confirmed') !== (m.ver !== null)) continue; if (f.payment && (f.payment === 'confirmed') !== (m.paid !== null)) continue;
    if (m.canc !== null) continue; const inR = (t: number | null) => t !== null && t >= from && t < to; const k = o.key;
    const lastRev = (type: string) => { const t = o.events.filter((e) => e.type === type && ms(e.rec ?? e.eff) < cutoff).map((e) => ms(e.rec ?? e.eff)); return t.length ? Math.max(...t) : -Infinity; };
    const verEntry = m.del === null ? null : Math.max(m.del, lastRev('delivery_verification_reversed')), payEntry = m.del === null ? null : Math.max(m.del, lastRev('payment_reversed'));
    const completed = m.del !== null && m.ver !== null && m.paid !== null ? Math.max(m.del, m.ver, m.paid) : null;
    const open = (seg: string, entered: number | null) => { if (entered !== null && entered < to) add('ee_open', seg, k, clock >= entered ? sec(entered, clock) : null); };
    if (m.whr !== null && m.ps === null && m.ready === null && m.del === null) open('s1', m.whr);
    if (m.ps !== null && m.ready === null && m.del === null) open('s2', m.ps);
    if (m.ready !== null && m.del === null) open('s3', m.ready);
    if (m.del !== null && m.ver === null) open('s4', verEntry); if (m.del !== null && m.paid === null) open('s5', payEntry);
    if (inR(m.pd)) { if (m.ps === null) add('ee_prep_active', 'missing', k); else if (m.pd! < m.ps) add('ee_prep_active', 'invalid_pairs', k); else add('ee_prep_active', 'valid_pairs', k, sec(m.ps, m.pd!)); }
    if (inR(m.ready)) { if (m.pd === null) add('ee_prep_lag', 'missing', k); else if (m.ready! < m.pd) add('ee_prep_lag', 'invalid_pairs', k); else add('ee_prep_lag', 'valid_pairs', k, sec(m.pd, m.ready!)); }
    if (inR(m.hand)) { if (m.ready === null) add('ee_ready_handover', 'missing', k); else if (m.hand! < m.ready) add('ee_ready_handover', 'invalid_pairs', k); else add('ee_ready_handover', 'valid_pairs', k, sec(m.ready, m.hand!)); }
    if (inR(m.del) && m.hand !== null) { if (m.del! < m.hand) add('ee_handover_delivery', 'invalid_pairs', k); else add('ee_handover_delivery', 'valid_pairs', k, sec(m.hand, m.del!)); }
    if (inR(completed)) {
      const matched = m.whr !== null && m.ps !== null && m.ready !== null && m.whr <= m.ps && m.ps <= m.ready && m.ready <= m.del! && m.del! <= m.ver! && m.del! <= m.paid!;
      if (!matched) add('ee_cohort', 'excluded', k);
      else { const cyc = sec(m.whr!, completed!), post = sec(m.del!, completed!); add('ee_cohort', 'orders', k, cyc); add('ee_cohort', 's1', k, sec(m.whr!, m.ps!)); add('ee_cohort', 's2', k, sec(m.ps!, m.ready!)); add('ee_cohort', 's3', k, sec(m.ready!, m.del!)); add('ee_cohort', 's4', k, sec(m.del!, m.ver!)); add('ee_cohort', 's5', k, sec(m.del!, m.paid!));
        add('ee_cohort', 'cycle', k, cyc); add('ee_cohort', 'post', k, post); add('ee_cohort', m.ver! > m.paid! ? 'post_ver' : m.paid! > m.ver! ? 'post_pay' : 'post_tie', k, post); }
    }
  }
  return out;
}

const STAGE_ENTER: Record<string, string> = { registration: 'order_registered', s1: 'warehouse_received', s2: 'preparation_started', s3: 'ready_for_collection', s4: 'delivery_recorded', s5: 'delivery_recorded' };
/** Oracle for the bottleneck sets (migration 20, without SLA snapshots), replayed from fixture descriptions. */
export function oracleBn(orders: FxOrder[], range: { from: string; to: string }, mode: 'asof' | 'current', f: OracleFilters = {}, now = Date.now()): Sets {
  const from = Date.parse(range.from), to = Date.parse(range.to); const cutoff = mode === 'current' ? Infinity : to; const clock = mode === 'current' ? now : to;
  const out: Sets = new Map(); const add = (m: string, sg: string, key: string, v: number | null = null) => { const k = `${m}|${sg}`; if (!out.has(k)) out.set(k, new Map()); out.get(k)!.set(key, v); };
  for (const o of orders) {
    const created = ms(o.created ?? o.received); if (!(created < cutoff)) continue; const m = milestonesAt(o, cutoff); const exp = o.expected ? ms(o.expected) : null;
    const wh = m.ready !== null ? 'Ready for Collection' : m.ps !== null ? 'Preparing' : m.whr !== null ? 'Pending Preparation' : null;
    if (f.rep && o.rep !== f.rep) continue; if (f.dept && (o.dept ?? null) !== f.dept) continue; if (f.warehouse && wh !== f.warehouse) continue;
    if (f.delivery && (f.delivery === 'delivered') !== (m.del !== null)) continue; if (f.verification && (f.verification === 'confirmed') !== (m.ver !== null)) continue; if (f.payment && (f.payment === 'confirmed') !== (m.paid !== null)) continue;
    if (m.canc !== null) continue; const inR = (t: number | null) => t !== null && t >= from && t < to; const k = o.key; const b = f.basis === 'created_at' ? created : ms(o.received);
    const replaced = new Set(o.events.filter((e) => e.corrects !== undefined).map((e) => e.corrects!));
    const deptAt = (type: string) => { let d: string | null | undefined; o.events.forEach((e, i) => { if (!replaced.has(i) && e.type === type && ms(e.eff) < cutoff) d = e.dept; }); return d ?? 'unassigned'; };
    const completed = m.del !== null && m.ver !== null && m.paid !== null ? Math.max(m.del, m.ver, m.paid) : null;
    if (b < to && completed === null && exp !== null && exp < clock && m.del === null) {
      const stage = m.ready !== null ? 's3' : m.ps !== null ? 's2' : m.whr !== null ? 's1' : 'registration'; const delay = (clock - exp) / 1000; const dept = deptAt(STAGE_ENTER[stage]);
      add('bn_delayed', 'orders', k, delay); add('bn_delayed', `stage:${stage}`, k, delay); add('bn_delayed', `dept:${dept}`, k, delay); add('bn_delayed', `cell:${dept}:${stage}`, k, delay);
    }
    const dur = (stage: string, end: number | null, start: number | null, endsAt: number | null) => { if (inR(endsAt) && start !== null && end !== null && end >= start) add('bn_dur', `dur:${stage}:${deptAt(STAGE_ENTER[stage])}`, k, (end - start) / 1000); };
    dur('s1', m.ps, m.whr, m.ps); dur('s2', m.ready, m.ps, m.ready); dur('s3', m.del, m.ready, m.del); dur('s4', m.ver, m.del, m.ver); dur('s5', m.paid, m.del, m.paid);
    if (exp !== null && inR(exp) && exp < clock && (m.del === null || m.del > exp)) {
      let dept: string | null | undefined = undefined; let best = -Infinity, bi = -1; o.events.forEach((e, i) => { if (replaced.has(i) || e.dept === undefined || e.dept === null) return; const t = ms(e.eff); if (t <= exp && ms(e.rec ?? e.eff) < cutoff && (t > best || (t === best && i > bi))) { best = t; bi = i; dept = e.dept; } });
      const MAPS: Record<string, string> = { warehouse_received: 's1', preparation_started: 's2', preparation_completed: 's2', ready_for_collection: 's3', customer_handover: 's3', order_registered: 'registration' }; let st = 'registration'; best = -Infinity; bi = -1;
      o.events.forEach((e, i) => { if (replaced.has(i) || !(e.type in MAPS)) return; const t = ms(e.eff); if (t <= exp && ms(e.rec ?? e.eff) < cutoff && (t > best || (t === best && i > bi))) { best = t; bi = i; st = MAPS[e.type]; } });
      add('bn_onset', 'orders', k); add('bn_onset', `dept:${dept ?? 'unassigned'}`, k); add('bn_onset', `stage:${st}`, k);
    }
    if (exp !== null && inR(exp) && exp < clock) {
      let n = 0, delivered = false, s = -Infinity; o.events.forEach((e, i) => { if (replaced.has(i) || !['delivery_recorded', 'delivery_reversed'].includes(e.type) || !(ms(e.rec ?? e.eff) < cutoff)) return;
        if (e.type === 'delivery_recorded') { if (!delivered) { if (Math.max(s, exp) < Math.min(ms(e.eff), cutoff)) n++; delivered = true; } } else if (delivered) { delivered = false; s = ms(e.rec ?? e.eff); } });
      if (!delivered && Math.max(s, exp) < cutoff) n++;
      if (n >= 2) { add('bn_repeat', 'repeat', k); add('bn_repeat', n === 2 ? 'episodes_2' : 'episodes_3plus', k); }
    }
  }
  return out;
}
export function quantile(sorted: number[], p: number): number { const pos = (sorted.length - 1) * p; const lo = Math.floor(pos), hi = Math.ceil(pos); return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo); }
/** Warehouse-heavy fixtures with departments on every event, reassignments, and delivery reversals (repeat episodes). */
export function bottleneckFixtures(seed: number, n: number): FxOrder[] {
  const r = rng(seed + 9000); const DEPTS = ['sales_operations', 'warehouse', 'finance', null] as const;
  return warehouseFixtures(seed, n).map((o) => {
    let cur: string | null = DEPTS[Math.floor(r() * 3)]; const events: FxEvent[] = [];
    for (const e of o.events) { if (e.type === 'warehouse_received' && r() < 0.8) cur = 'warehouse'; events.push({ ...e, dept: cur }); if (r() < 0.15) { const next = DEPTS[Math.floor(r() * 4)]; const t = ms(e.eff) + 60_000; events.push({ type: 'department_reassigned', eff: iso(t), rec: iso(t), dept: next }); cur = next; } }
    return { ...o, events };
  });
}
