import { useEffect, useState } from 'react';

/** True under 640px: the tree collapses into the breadcrumb. Safe where matchMedia is missing (jsdom). */
export function useNarrow(query = '(max-width: 640px)'): boolean {
  const supported = typeof window !== 'undefined' && typeof window.matchMedia === 'function';
  const [narrow, setNarrow] = useState(() => (supported ? window.matchMedia(query).matches : false));
  useEffect(() => {
    if (!supported) return;
    const mq = window.matchMedia(query);
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    setNarrow(mq.matches);
    return () => mq.removeEventListener('change', onChange);
  }, [query, supported]);
  return narrow;
}
