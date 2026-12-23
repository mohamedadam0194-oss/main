import { TONE_CLASSES, type Tone } from '@/domain/status-style';
import { BTN_PRIMARY, BTN_SECONDARY, BTN_DANGER, INPUT } from '@/components/ui/styles';

const TOKENS = ['canvas', 'surface', 'sunken', 'line', 'control', 'ink', 'muted', 'brand', 'brand-soft'] as const;
const TONES: { tone: Tone; label: string }[] = [{ tone: 'green', label: 'Completed' }, { tone: 'yellow', label: 'Pending preparation' }, { tone: 'blue', label: 'Preparing' }, { tone: 'red', label: 'Delayed' }, { tone: 'gray', label: 'Cancelled' }];
const DOT: Record<Tone, string> = { green: 'bg-done-fill', yellow: 'bg-wait-fill', blue: 'bg-active-fill', red: 'bg-late-fill', gray: 'bg-void-fill' };
const BG: Record<string, string> = { canvas: 'bg-canvas', surface: 'bg-surface', sunken: 'bg-sunken', line: 'bg-line', control: 'bg-control', ink: 'bg-ink', muted: 'bg-muted', brand: 'bg-brand', 'brand-soft': 'bg-brand-soft' };

/** Development reference: tokens, type scale, controls and status colours in the current theme. */
export function KitScreen() {
  return (
    <div className="space-y-8">
      <header><h1 className="text-title">Design kit</h1><p className="text-body text-muted">Tokens, type and control specimens (not interactive) as rendered in the current theme.</p></header>
      <section aria-labelledby="k-colors" className="space-y-3"><h2 id="k-colors" className="text-section">Colour tokens</h2>
        <ul className="grid grid-cols-3 gap-3 min-[720px]:grid-cols-9">{TOKENS.map((t) => <li key={t} className="space-y-1"><span className={`block h-12 rounded-control border border-line ${BG[t]}`} /><span className="text-note text-muted">{t}</span></li>)}</ul></section>
      <section aria-labelledby="k-status" className="space-y-3"><h2 id="k-status" className="text-section">Status</h2>
        <ul className="flex flex-wrap gap-2">{TONES.map(({ tone, label }) => <li key={tone}><span className={`inline-flex items-center gap-1.5 rounded-badge px-2 py-0.5 text-note font-medium ring-1 ring-inset ${TONE_CLASSES[tone]}`}><span aria-hidden className={`size-1.5 rounded-full ${DOT[tone]}`} />{label}</span></li>)}</ul></section>
      <section aria-labelledby="k-type" className="space-y-1"><h2 id="k-type" className="text-section">Type</h2>
        <p className="text-title">Page title 24 / 32</p><p className="text-section">Section title 16 / 24</p><p className="text-figure">1,284 key figure</p><p className="text-body">Body and tables 14 / 20 — <bdi>شركة النور للتجارة</bdi> and Nile Trading Co.</p><p className="text-note text-muted">Notes and table headers 12 / 16</p></section>
      <section aria-labelledby="k-controls" className="space-y-3"><h2 id="k-controls" className="text-section">Controls</h2>
        <div className="flex flex-wrap items-center gap-3"><span className={BTN_PRIMARY}>Verify delivery</span><span className={BTN_SECONDARY}>Export</span><span className={BTN_DANGER}>Cancel order</span><input aria-label="Sample input" placeholder="Search orders" className={`${INPUT} max-w-60`} /></div></section>
    </div>
  );
}
