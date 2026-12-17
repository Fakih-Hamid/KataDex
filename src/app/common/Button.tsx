import type { ButtonHTMLAttributes, ReactNode } from 'react';
import styles from './Button.module.css';

export function Button({
  variant = 'secondary',
  children,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; children: ReactNode }) {
  return (
    <button type="button" className={`${styles.btn} ${styles[variant]} ${className ?? ''}`} {...rest}>
      {children}
    </button>
  );
}
