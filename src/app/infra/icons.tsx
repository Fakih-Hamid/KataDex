/** Inline 16px stroke icons (original artwork). Decorative: always paired with text. */
import type { NodeType } from '@/engine/infra/consoles';

export type IconName = 'server' | 'vm' | 'datastore' | 'folder' | 'datacenter' | 'record' | 'info' | 'link' | 'terminal' | 'file' | 'chevron' | 'event' | 'role' | 'service';

const PATHS: Record<IconName, string> = {
  server: 'M3 4h10v3H3zM3 9h10v3H3zM5.5 5.5h.01M5.5 10.5h.01',
  vm: 'M2.5 3.5h11v7h-11zM6 13h4M8 10.5V13',
  datastore: 'M8 2.5c3 0 5 .9 5 2s-2 2-5 2-5-.9-5-2 2-2 5-2zM3 4.5v7c0 1.1 2 2 5 2s5-.9 5-2v-7M3 8c0 1.1 2 2 5 2s5-.9 5-2',
  folder: 'M2.5 4.5h4l1.5 1.5h5.5v6.5h-11z',
  datacenter: 'M3 13V5l5-2.5L13 5v8M6 13V9h4v4',
  record: 'M4 2.5h6l2.5 2.5v8.5h-8.5zM10 2.5V5h2.5',
  info: 'M8 2.5a5.5 5.5 0 110 11 5.5 5.5 0 010-11zM8 7.2V11M8 5.3h.01',
  link: 'M6.5 9.5l3-3M5 11a2.5 2.5 0 01-3.5-3.5l2-2A2.5 2.5 0 017 7M11 5a2.5 2.5 0 013.5 3.5l-2 2A2.5 2.5 0 019 9',
  terminal: 'M2.5 3.5h11v9h-11zM5 6.5l2 1.5-2 1.5M8 10h3',
  file: 'M4 2.5h6l2.5 2.5v8.5h-8.5zM10 2.5V5h2.5M6 8.5h4M6 11h4',
  chevron: 'M6 4l4 4-4 4',
  event: 'M8 2.5l5.5 10h-11zM8 7v2.5M8 11.2h.01',
  role: 'M8 2.5l1.6 3.3 3.6.5-2.6 2.5.6 3.6L8 10.7l-3.2 1.7.6-3.6L2.8 6.3l3.6-.5z',
  service: 'M8 5.5a2.5 2.5 0 110 5 2.5 2.5 0 010-5zM8 2.5v1.5M8 12v1.5M2.5 8H4M12 8h1.5M4.1 4.1l1.1 1.1M10.8 10.8l1.1 1.1M4.1 11.9l1.1-1.1M10.8 5.2l1.1-1.1',
};

export function Icon({ name, className }: { name: IconName; className?: string | undefined }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d={PATHS[name]} />
    </svg>
  );
}

export function iconForNode(type: NodeType): IconName {
  switch (type) {
    case 'host':
    case 'server':
      return 'server';
    case 'vm':
      return 'vm';
    case 'datastore':
      return 'datastore';
    case 'folder':
      return 'folder';
    case 'datacenter':
      return 'datacenter';
    case 'event':
      return 'event';
    case 'role':
      return 'role';
    case 'service':
      return 'service';
    default:
      return 'record';
  }
}
