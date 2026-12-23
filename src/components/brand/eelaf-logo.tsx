/** EELAF logo, drawn from the vector artwork in the brand guidelines (primary lockup, p.9). Colours are the brand's exact Circuit Red and Graphite;
 *  the wordmark follows the surface (Graphite on light, white on dark) as the guidelines allow for counter-colour versions. Never recolour, stretch or add effects. */
const RED = '#CC3333';
const MARK = "M 0.02 98.05 L 97.65 98.05 L 97.65 0.42 L 0.02 0.42 Z M 81.38 32.96 L 48.83 32.96 L 48.83 49.24 L 81.38 49.24 L 81.38 65.51 L 48.83 65.51 L 48.83 81.78 L 16.29 81.78 L 16.29 65.51 L 48.83 65.51 L 48.83 49.24 L 16.29 49.24 L 16.29 32.96 L 48.83 32.96 L 48.83 16.69 L 81.38 16.69 Z M 81.38 32.96";
const REG = ["M 108.01 11.17 C 109.93 11.17 111.34 10.72 112.23 9.82 C 113.12 8.92 113.57 7.52 113.57 5.6 C 113.57 3.68 113.12 2.27 112.23 1.38 C 111.34 0.49 109.93 0.04 108.01 0.04 C 106.09 0.04 104.68 0.49 103.78 1.38 C 102.88 2.27 102.43 3.68 102.43 5.6 C 102.43 7.52 102.88 8.92 103.78 9.82 C 104.68 10.72 106.09 11.17 108.01 11.17 M 104.02 2.96 C 104.3 2.31 104.76 1.85 105.4 1.55 C 106.04 1.26 106.91 1.11 108.01 1.11 C 109.11 1.11 109.98 1.26 110.61 1.55 C 111.24 1.85 111.7 2.31 111.99 2.96 C 112.27 3.61 112.41 4.49 112.41 5.6 C 112.41 6.72 112.27 7.61 111.99 8.25 C 111.7 8.9 111.24 9.37 110.61 9.66 C 109.98 9.95 109.11 10.1 108.01 10.1 C 106.91 10.1 106.04 9.95 105.4 9.66 C 104.76 9.37 104.3 8.9 104.02 8.25 C 103.73 7.61 103.59 6.72 103.59 5.6 C 103.59 4.49 103.73 3.61 104.02 2.96", "M 107.3 6.67 L 108.05 6.67 L 108.9 8.65 L 110.68 8.65 L 109.54 6.45 C 109.84 6.3 110.06 6.07 110.22 5.76 C 110.37 5.45 110.46 5.06 110.46 4.6 C 110.46 3.22 109.78 2.54 108.42 2.54 L 105.73 2.54 L 105.73 8.65 L 107.3 8.65 Z M 107.3 3.8 L 108.14 3.8 C 108.4 3.8 108.59 3.83 108.67 3.88 C 108.76 3.94 108.81 4.05 108.81 4.21 L 108.81 5.05 C 108.81 5.21 108.76 5.32 108.66 5.38 C 108.57 5.44 108.39 5.47 108.14 5.47 L 107.3 5.47 Z M 107.3 3.8"];
const WORD = ["M 136.87 56.09 L 159.28 56.09 L 159.28 44.02 L 136.87 44.02 L 136.87 34.77 L 161.6 34.77 L 161.6 22.84 L 124.08 22.84 L 124.08 78.64 L 161.73 78.64 L 161.73 66.7 L 136.87 66.7 Z M 136.87 56.09", "M 206.94 66.7 L 182.08 66.7 L 182.08 56.09 L 204.49 56.09 L 204.49 44.02 L 182.08 44.02 L 182.08 34.77 L 206.8 34.77 L 206.8 22.84 L 169.3 22.84 L 169.3 78.64 L 206.94 78.64 Z M 206.94 66.7", "M 264.51 22.83 L 249.2 66.7 L 227.35 66.7 L 227.35 22.83 L 214.51 22.83 L 214.51 78.64 L 258.45 78.64 L 262.94 66.27 L 282.88 66.27 L 287.44 78.64 L 300.86 78.64 L 281.37 22.83 Z M 267.17 54.26 L 272.91 35.23 L 278.65 54.26 Z M 267.17 54.26", "M 344.96 34.77 L 344.96 22.83 L 307.52 22.83 L 307.52 78.64 L 320.29 78.64 L 320.29 56.09 L 344.86 56.09 L 344.86 44.02 L 320.29 44.02 L 320.29 34.77 Z M 344.96 34.77"];

/** The emblem on its own (favicons, avatars, narrow spaces). */
export function EelafMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 97.7 98.0" aria-hidden className={`shrink-0 ${className ?? ''}`}><path fill={RED} d={MARK} /></svg>
  );
}

/** The primary horizontal lockup. `height` is the height of the emblem; the clear zone around it is the caller's to keep. */
export function EelafLogo({ height = 32, className, label = 'EELAF' }: { height?: number; className?: string; label?: string }) {
  return (
    <svg height={height} width={(height * 345.0) / 98.0} viewBox="0 0 345.0 98.0" role="img" aria-label={label} className={`shrink-0 ${className ?? ''}`}>
      <path fill={RED} d={MARK} />
      {REG.map((d, i) => <path key={i} fill={RED} d={d} />)}
      {WORD.map((d, i) => <path key={i} fill="var(--logo-word)" d={d} />)}
    </svg>
  );
}
