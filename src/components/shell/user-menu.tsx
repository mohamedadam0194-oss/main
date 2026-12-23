'use client';
import { LogOut } from 'lucide-react';
import { Menu, MenuPopup, MenuItem, MenuSeparator } from '@/components/ui/menu';
import { ThemeChoiceItems } from './theme-choice';

function initials(name: string) { const p = name.trim().split(/\s+/); return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase() || '?'; }

export function UserMenu({ name, role }: { name: string; role: string }) {
  const roleLabel = role.replace('_', ' ');
  return (
    <Menu.Root>
      <Menu.Trigger className="flex h-10 items-center gap-2 rounded-control ps-1 pe-2 hover:bg-sunken data-[popup-open]:bg-sunken md:pe-3">
        <span aria-hidden className="grid size-8 place-items-center rounded-full bg-brand text-note font-semibold text-on-fill">{initials(name)}</span>
        {/* The accessible name is built from real text: the person's name and role (visible from md up), then "Account menu". */}
        <bdi className="sr-only md:hidden">{name}</bdi>
        <span className="hidden text-start leading-tight md:block"><bdi className="block text-body font-medium">{name}</bdi>{' '}<span className="block text-note capitalize text-muted">{roleLabel}</span></span>
        <span className="sr-only"> Account menu</span>
      </Menu.Trigger>
      <MenuPopup>
        <div className="px-3 py-2"><bdi className="block text-body font-medium">{name}</bdi><span className="block text-note capitalize text-muted">{roleLabel}</span></div>
        <MenuSeparator />
        <ThemeChoiceItems />
        <MenuSeparator />
        <form action="/auth/signout" method="post"><MenuItem render={<button type="submit" />} className="w-full"><LogOut size={18} aria-hidden /> Sign out</MenuItem></form>
      </MenuPopup>
    </Menu.Root>
  );
}
