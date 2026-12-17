/**
 * KataDex mark: a vermilion hanko (seal) with a bold K and a cursor block, slightly tilted like a
 * stamp impression. The seal carries 型 (kata, "form") as the maker's mark. Inline SVG, no asset.
 */
export function Logo({ size = 36, title = 'KataDex' }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title} focusable="false">
      <g transform="rotate(-6 32 32)">
        <rect x="4" y="4" width="56" height="56" rx="4" fill="#ff4a2d" />
        <rect x="9" y="9" width="46" height="46" rx="2" fill="none" stroke="#f4efe6" strokeWidth="2.5" />
        {/* K stem */}
        <rect x="17" y="17" width="8" height="30" fill="#f4efe6" />
        {/* K arms as a prompt chevron */}
        <path d="M27 32 L40 18 L46 24 L38 32 L46 40 L40 46 Z" fill="#f4efe6" />
        {/* cursor block */}
        <rect x="42" y="40" width="7" height="8" fill="#f4efe6" />
        <text x="17" y="52" fontSize="7" fontWeight="700" fill="#f4efe6" fontFamily="serif">型</text>
      </g>
    </svg>
  );
}

export function DestinationIcon({ kind, size = 18 }: { kind: 'terminal' | 'input' | 'code' | 'infra' | 'soc'; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'square' as const, strokeLinejoin: 'miter' as const, 'aria-hidden': true, focusable: 'false' as const };
  switch (kind) {
    case 'terminal':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" />
          <path d="M7 9l3 3-3 3M12 15h5" />
        </svg>
      );
    case 'input':
      return (
        <svg {...common}>
          <rect x="2" y="6" width="20" height="12" />
          <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
        </svg>
      );
    case 'code':
      return (
        <svg {...common}>
          <path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" />
        </svg>
      );
    case 'infra':
      return (
        <svg {...common}>
          <rect x="4" y="3" width="16" height="6" />
          <rect x="4" y="10" width="16" height="6" />
          <rect x="4" y="17" width="16" height="4" />
          <path d="M7 6h.01M7 13h.01M7 19h.01" />
        </svg>
      );
    case 'soc':
      return (
        <svg {...common}>
          <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
      );
  }
}
