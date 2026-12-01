// Decorative line art (aria-hidden). Kept as inline SVG so it inherits theme colours.
export function Sprig({ className = '' }: { className?: string }) {
  return (
    <svg className={`sprig ${className}`} viewBox="0 0 200 260" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
      <path d="M100 255 C 98 200, 104 140, 96 70 C 92 40, 100 20, 108 5" />
      {[
        [99, 220, -1], [100, 195, 1], [99, 170, -1], [100, 145, 1], [98, 120, -1], [97, 96, 1], [96, 74, -1], [99, 50, 1], [104, 28, -1],
      ].map(([x, y, d], i) => {
        const s = 1 - i * 0.07;
        const lx = x + d * 46 * s;
        const ly = y - 26 * s;
        return (
          <g key={i}>
            <path d={`M${x} ${y} Q ${x + d * 20 * s} ${y - 30 * s}, ${lx} ${ly} Q ${x + d * 34 * s} ${y + 4 * s}, ${x} ${y}`} />
            <path d={`M${x} ${y} Q ${x + d * 22 * s} ${y - 12 * s}, ${lx - d * 6 * s} ${ly + 3 * s}`} opacity="0.6" />
          </g>
        );
      })}
    </svg>
  );
}

export function Ornament() {
  return (
    <div className="ornament" aria-hidden="true">
      <svg width="54" height="14" viewBox="0 0 54 14" fill="none" stroke="currentColor" strokeWidth="1.2">
        <path d="M2 7 H18 M36 7 H52" />
        <path d="M27 1 L33 7 L27 13 L21 7 Z" />
        <circle cx="27" cy="7" r="1.4" fill="currentColor" />
      </svg>
    </div>
  );
}
