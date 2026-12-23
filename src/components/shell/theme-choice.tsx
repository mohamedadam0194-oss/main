'use client';
import { useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Menu } from '@/components/ui/menu';
import { THEME_KEY, resolveTheme, type ThemeChoice } from '@/lib/theme';

const OPTIONS: { value: ThemeChoice; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', Icon: Sun }, { value: 'dark', label: 'Dark', Icon: Moon }, { value: 'system', label: 'System', Icon: Monitor },
];

function stored(): ThemeChoice { try { const v = localStorage.getItem(THEME_KEY); return v === 'light' || v === 'dark' ? v : 'system'; } catch { return 'system'; } }

/** Light / dark / system, remembered per device. The pre-paint script in the root layout applies it before first paint. */
export function ThemeChoiceItems() {
  const [choice, setChoice] = useState<ThemeChoice>(() => (typeof window === 'undefined' ? 'system' : stored()));
  const apply = (v: string) => {
    const c = v as ThemeChoice; setChoice(c);
    try { localStorage.setItem(THEME_KEY, c); } catch { /* private mode: the choice lasts for this page only */ }
    document.documentElement.dataset.theme = resolveTheme(c, matchMedia('(prefers-color-scheme: dark)').matches);
  };
  return (
    <Menu.Group>
      <Menu.GroupLabel className="px-3 py-1 text-note text-muted">Theme</Menu.GroupLabel>
      <Menu.RadioGroup value={choice} onValueChange={apply}>
        {OPTIONS.map(({ value, label, Icon }) => (
          <Menu.RadioItem key={value} value={value} closeOnClick={false} className="flex min-h-10 cursor-default items-center gap-2 rounded-control px-3 text-body outline-none data-[highlighted]:bg-sunken">
            <Icon size={18} aria-hidden /> <span className="flex-1">{label}</span>
            <Menu.RadioItemIndicator className="text-brand" aria-hidden>✓</Menu.RadioItemIndicator>
          </Menu.RadioItem>
        ))}
      </Menu.RadioGroup>
    </Menu.Group>
  );
}
