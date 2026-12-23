'use client';
import { Tabs as BaseTabs } from '@base-ui/react/tabs';

/** Styled Base UI tabs. All panels stay in the page (the data is already loaded), so switching is instant and works with the keyboard (arrow keys). */
export function Tabs({ tabs, defaultValue, label }: { tabs: { value: string; label: string; panel: React.ReactNode }[]; defaultValue: string; label: string }) {
  return (
    <BaseTabs.Root defaultValue={defaultValue}>
      <BaseTabs.List aria-label={label} className="mb-3 flex gap-1 border-b border-line">
        {tabs.map((t) => <BaseTabs.Tab key={t.value} value={t.value} className="-mb-px min-h-11 border-b-2 border-transparent px-4 text-body font-medium text-muted outline-none hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand data-[active]:border-brand data-[active]:text-ink">{t.label}</BaseTabs.Tab>)}
      </BaseTabs.List>
      {tabs.map((t) => <BaseTabs.Panel key={t.value} value={t.value} keepMounted className="outline-none"><div className="grid gap-3 lg:grid-cols-2">{t.panel}</div></BaseTabs.Panel>)}
    </BaseTabs.Root>
  );
}
