'use client';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import type { ComponentProps } from 'react';

/** Styled Base UI menu: one look for every menu in the product (user menu, "More actions", column menu). */
export const Menu = BaseMenu;
export function MenuPopup({ children, align = 'end', className = '' }: { children: React.ReactNode; align?: 'start' | 'center' | 'end'; className?: string }) {
  return (
    <BaseMenu.Portal>
      <BaseMenu.Positioner align={align} sideOffset={6} className="z-50">
        <BaseMenu.Popup className={`so-pop min-w-52 rounded-group border border-line bg-surface p-1 text-body text-ink shadow-float outline-none ${className}`}>{children}</BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  );
}
export function MenuItem({ destructive, className = '', ...p }: ComponentProps<typeof BaseMenu.Item> & { destructive?: boolean }) {
  return <BaseMenu.Item {...p} className={`flex min-h-10 cursor-default items-center gap-2 rounded-control px-3 text-body outline-none data-[highlighted]:bg-sunken ${destructive ? 'text-late-text' : 'text-ink'} ${className}`} />;
}
export const MenuSeparator = () => <BaseMenu.Separator className="my-1 h-px bg-line" />;
