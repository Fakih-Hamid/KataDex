import { useEffect, useState } from 'react';

/**
 * One polite live region per exercise. Re-announces the same text by toggling a suffix so
 * screen readers notice repeated results without duplicating visual output.
 */
export function LiveRegion({ message }: { message: string }) {
  const [tick, setTick] = useState(0);
  useEffect(() => setTick((n) => n + 1), [message]);
  return (
    <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
      {message}
      {tick % 2 === 0 ? '' : '​'}
    </div>
  );
}
