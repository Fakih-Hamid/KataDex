import { useId } from 'react';
import styles from './Select.module.css';

export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  compact = false,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  compact?: boolean;
}) {
  const id = useId();
  return (
    <label className={`${styles.wrap} ${compact ? styles.compact : ''}`} htmlFor={id}>
      <span className={compact ? 'visually-hidden' : styles.label}>{label}</span>
      <select id={id} className={styles.select} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
