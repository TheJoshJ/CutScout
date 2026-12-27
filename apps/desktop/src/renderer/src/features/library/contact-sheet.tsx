/** A contact sheet with one frame circled: what CutScout does, drawn the way editors did it. */
export function ContactSheet({ className }: { className?: string }): React.JSX.Element {
  const frames = Array.from({ length: 12 }, (_, index) => ({ x: 8 + index % 4 * 78, y: 16 + Math.floor(index / 4) * 62, shade: [0.10, 0.17, 0.13, 0.22, 0.15, 0.09, 0.20, 0.12, 0.18, 0.14, 0.11, 0.16][index]! }))
  return (
    <svg viewBox="0 0 320 206" aria-hidden="true" className={className}>
      {[0, 1, 2].map((row) => (
        <g key={row}>
          <rect x="0" y={6 + row * 62} width="320" height="56" rx="3" fill="var(--foreground)" />
          {Array.from({ length: 26 }, (_, index) => [8, 56].map((offset) => (
            <rect key={`${index}-${offset}`} x={5 + index * 12.2} y={offset + row * 62} width="5" height="4" rx="1" fill="var(--background)" />
          )))}
        </g>
      ))}
      {frames.map((frame) => <rect key={`${frame.x}-${frame.y}`} x={frame.x} y={frame.y} width="70" height="37" rx="1.5" fill="var(--background)" fillOpacity={1 - frame.shade * 2.4} />)}
      <path d="M169 81c17-9 62-10 76 5 13 14 6 34-14 41-22 8-62 7-73-7-12-15 0-36 23-42 15-4 38-5 52-1" fill="none" stroke="var(--mark)" strokeWidth="6" strokeLinecap="round" pathLength="1" className="[stroke-dasharray:1] motion-safe:animate-[draw_700ms_300ms_ease-out_both]" />
    </svg>
  )
}
