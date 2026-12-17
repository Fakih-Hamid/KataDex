/**
 * Single source of truth for the product identity.
 * Change the label here and it changes everywhere.
 */
export const product = {
  name: 'KataDex',
  packageName: 'katadex',
  tagline: 'Look it up. Try it. Make it stick.',
  description:
    'An interactive IT reference with hands-on practice for terminal commands, keyboard shortcuts, trackpad gestures, infrastructure and SOC analysis.',
  /** Bumped when the shape of persisted local records changes. */
  storageSchemaVersion: 1,
  storageKeyPrefix: 'katadex',
} as const;
