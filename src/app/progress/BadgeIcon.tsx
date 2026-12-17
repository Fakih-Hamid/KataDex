import type { Badge } from '@/engine/progress/gamification';

export function BadgeIcon({ icon, size = 22 }: { icon: Badge['icon']; size?: number }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, focusable: 'false' as const };
  switch (icon) {
    case 'spark':
      return <svg {...p}><path d="M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" /></svg>;
    case 'star':
      return <svg {...p}><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" /></svg>;
    case 'shield':
      return <svg {...p}><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></svg>;
    case 'rack':
      return <svg {...p}><rect x="4" y="3" width="16" height="6" rx="2" /><rect x="4" y="10" width="16" height="6" rx="2" /><rect x="4" y="17" width="16" height="4" rx="2" /></svg>;
    case 'keys':
      return <svg {...p}><rect x="2" y="6" width="20" height="12" rx="3" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" /></svg>;
    case 'terminal':
      return <svg {...p}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M7 9l3 3-3 3M12 15h5" /></svg>;
    case 'globe':
      return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></svg>;
    case 'trophy':
      return <svg {...p}><path d="M8 4h8v5a4 4 0 0 1-8 0z" /><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M9 17h6" /></svg>;
    case 'compass':
      return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M15 9l-2 5-5 2 2-5z" /></svg>;
  }
}
