'use client';
/** A select that applies itself: choosing a value submits its GET form, so the filter lives in the URL at once. Without JavaScript the Apply button still works. */
export function InstantSelect({ className, children, ...p }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={className} onChange={(e) => e.currentTarget.form?.requestSubmit()}>{children}</select>;
}
