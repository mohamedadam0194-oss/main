/** Shared class strings so every control looks the same. 44px on touch, 40px on desktop. */
export const CONTROL_H = 'h-11 min-[720px]:h-10';
export const INPUT = `${CONTROL_H} w-full rounded-control border border-control bg-surface px-3 text-body text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand disabled:opacity-60`;
export const BTN = `inline-flex ${CONTROL_H} items-center justify-center gap-2 rounded-control px-4 text-body font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-60`;
export const BTN_PRIMARY = `${BTN} bg-brand text-on-fill hover:brightness-110`;
export const BTN_SECONDARY = `${BTN} border border-control bg-surface text-ink hover:bg-sunken`;
export const BTN_DANGER = `${BTN} border border-late-fill bg-surface text-late-text hover:bg-late-bg`;
