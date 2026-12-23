/** The product mark: the forked path in miniature (one line that splits in two and rejoins). */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden className="shrink-0 text-brand">
      <rect width="32" height="32" rx="8" fill="currentColor" />
      <path d="M6 16h6c3 0 3-6 7-6h7M6 16h6c3 0 3 6 7 6h7" stroke="var(--surface)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
