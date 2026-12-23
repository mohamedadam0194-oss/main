/** The product's signature, drawn large: every order travels one path, then splits into two independent checks (verification and payment) that meet at Completed.
 *  Decorative on the sign-in page, hence aria-hidden. The overview's flow band uses the same shape with real counts. */
export function ForkPath({ className = '' }: { className?: string }) {
  const stage = (x: number, y: number, label: string, big = false) => (
    <g key={label}><circle cx={x} cy={y} r={big ? 9 : 7} fill="var(--surface)" stroke="var(--brand)" strokeWidth="3" />
      {label ? <text x={x} y={y + (y < 180 ? -22 : y > 180 ? 30 : 34)} textAnchor="middle" fontSize="13" fill="var(--muted)" fontFamily="var(--font-sans)">{label}</text> : null}</g>
  );
  return (
    <svg viewBox="0 0 700 360" role="presentation" aria-hidden focusable="false" className={className}>
      <g fill="none" stroke="var(--brand)" strokeLinecap="round" strokeLinejoin="round">
        <path d="M36 180H360" strokeWidth="30" opacity="0.2" />
        <path d="M36 180H360" strokeWidth="6" />
        <path d="M360 180C410 180 410 104 462 104H520C548 104 556 160 590 180" strokeWidth="16" opacity="0.2" />
        <path d="M360 180C410 180 410 256 462 256H520C548 256 556 200 590 180" strokeWidth="16" opacity="0.2" />
        <path d="M360 180C410 180 410 104 462 104H520C548 104 556 160 590 180" strokeWidth="4" />
        <path d="M360 180C410 180 410 256 462 256H520C548 256 556 200 590 180" strokeWidth="4" />
      </g>
      {stage(70, 180, 'New')}{stage(150, 180, 'Preparing')}{stage(240, 180, 'Ready')}{stage(330, 180, 'Delivered')}
      {stage(480, 104, 'Verified')}{stage(480, 256, 'Paid')}{stage(596, 180, '', true)}<text x="614" y="185" fontSize="13" fill="var(--muted)" fontFamily="var(--font-sans)">Completed</text>
    </svg>
  );
}
