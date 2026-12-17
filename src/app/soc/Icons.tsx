/** Inline SVG icons for the SOC console (16–18px, stroke 2). Decorative: text labels always sit beside them. */
export type IconName = 'queue' | 'table' | 'timeline' | 'notebook' | 'pin' | 'clock' | 'filter' | 'check' | 'rack' | 'spark' | 'alert';

const PATHS: Record<IconName, string> = {
  queue: 'M4 6h16M4 12h16M4 18h10',
  table: 'M3 5h18v14H3zM3 10h18M9 5v14',
  timeline: 'M12 3v18M12 7h7M12 12h-7M12 17h7',
  notebook: 'M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6zM6 3v18M10 8h5M10 12h5',
  pin: 'M12 17v5M8 7l1 7h6l1-7M7 3h10v4H7z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8v4l3 2',
  filter: 'M3 5h18l-7 8v6l-4-2v-4z',
  check: 'M4 12l5 5L20 6',
  rack: 'M4 3h16v18H4zM4 9h16M4 15h16M8 6h.01M8 12h.01M8 18h.01',
  spark: 'M12 2l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 15l1 3 3 1-3 1-1 3-1-3-3-1 3-1z',
  alert: 'M12 3l10 18H2zM12 10v4M12 17v.01',
};

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string | undefined }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
