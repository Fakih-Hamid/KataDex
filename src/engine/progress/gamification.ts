/**
 * Gamification derived entirely from the minimal review records: XP, levels, per-track progress
 * and badges. Nothing extra is persisted, nothing depends on wall-clock time, and nothing punishes
 * absence (no streaks, no decay). Levels are playful labels, never professional titles.
 */
import type { ReviewRecord } from '../review/types.ts';
import type { ProfileId, SkillId, TrackId } from '../shared/types.ts';
import { TRACKS } from '../shared/types.ts';

export interface SkillMeta {
  id: SkillId;
  track: TrackId;
  fundamental: boolean;
  /** Profiles the skill has a playable answer for. */
  profiles: readonly ProfileId[];
}

export const XP_BY_STATE: Readonly<Record<ReviewRecord['state'], number>> = {
  introduced: 0,
  guided: 5,
  demonstrated: 25,
  retained: 50,
};
/** Extra XP per successive independent success on a due date (interval step). */
export const XP_PER_STEP = 4;

export const LEVELS: readonly { level: number; xp: number; name: string }[] = [
  { level: 1, xp: 0, name: 'Curious' },
  { level: 2, xp: 40, name: 'Explorer' },
  { level: 3, xp: 110, name: 'Regular' },
  { level: 4, xp: 220, name: 'Fluent' },
  { level: 5, xp: 380, name: 'Reflex' },
  { level: 6, xp: 600, name: 'Muscle memory' },
  { level: 7, xp: 900, name: 'Second nature' },
  { level: 8, xp: 1300, name: 'Veteran' },
  { level: 9, xp: 1800, name: 'Legend' },
  { level: 10, xp: 2500, name: 'Kata master' },
];

export interface LevelInfo {
  level: number;
  name: string;
  xp: number;
  /** XP at the start of this level. */
  floor: number;
  /** XP needed to reach the next level, or null at the top. */
  next: number | null;
  /** 0..1 progress within the level. */
  progress: number;
}

export function xpOfRecord(r: ReviewRecord): number {
  return XP_BY_STATE[r.state] + XP_PER_STEP * Math.max(0, r.step);
}

export function totalXp(records: readonly ReviewRecord[]): number {
  return records.reduce((sum, r) => sum + xpOfRecord(r), 0);
}

export function levelFor(xp: number): LevelInfo {
  let current = LEVELS[0]!;
  let next: (typeof LEVELS)[number] | null = null;
  for (let i = 0; i < LEVELS.length; i++) {
    const l = LEVELS[i]!;
    if (xp >= l.xp) {
      current = l;
      next = LEVELS[i + 1] ?? null;
    }
  }
  const span = next ? next.xp - current.xp : 1;
  const progress = next ? Math.min(1, Math.max(0, (xp - current.xp) / span)) : 1;
  return { level: current.level, name: current.name, xp, floor: current.xp, next: next ? next.xp : null, progress };
}

export interface TrackProgress {
  track: TrackId;
  /** Distinct skills with any record (introduced or better). */
  touched: number;
  /** Distinct skills demonstrated or retained on at least one profile. */
  demonstrated: number;
  retained: number;
  /** Denominator: playable skills of the track in the catalog. */
  total: number;
  /** Fundamentals demonstrated / fundamentals total. */
  basicsDone: number;
  basicsTotal: number;
  xp: number;
}

function bestState(records: readonly ReviewRecord[]): ReviewRecord['state'] | null {
  const order: ReviewRecord['state'][] = ['introduced', 'guided', 'demonstrated', 'retained'];
  let best = -1;
  for (const r of records) best = Math.max(best, order.indexOf(r.state));
  return best < 0 ? null : order[best]!;
}

export function trackProgress(records: readonly ReviewRecord[], skills: readonly SkillMeta[]): TrackProgress[] {
  const byId = new Map(skills.map((s) => [s.id, s]));
  return TRACKS.map((track) => {
    const trackSkills = skills.filter((s) => s.track === track);
    const recs = records.filter((r) => byId.get(r.skillId)?.track === track);
    const perSkill = new Map<SkillId, ReviewRecord[]>();
    for (const r of recs) perSkill.set(r.skillId, [...(perSkill.get(r.skillId) ?? []), r]);
    let demonstrated = 0;
    let retained = 0;
    let basicsDone = 0;
    for (const [id, rs] of perSkill) {
      const best = bestState(rs);
      if (best === 'demonstrated' || best === 'retained') {
        demonstrated += 1;
        if (byId.get(id)?.fundamental) basicsDone += 1;
      }
      if (best === 'retained') retained += 1;
    }
    return {
      track,
      touched: perSkill.size,
      demonstrated,
      retained,
      total: trackSkills.length,
      basicsDone,
      basicsTotal: trackSkills.filter((s) => s.fundamental).length,
      xp: recs.reduce((s, r) => s + xpOfRecord(r), 0),
    };
  });
}

export interface Badge {
  id: string;
  name: string;
  description: string;
  /** Emoji-free glyph id for the UI's SVG set. */
  icon: 'spark' | 'star' | 'shield' | 'rack' | 'keys' | 'terminal' | 'globe' | 'trophy' | 'compass';
}

export const BADGES: readonly Badge[] = [
  { id: 'first-success', name: 'First kata', description: 'One skill demonstrated without help.', icon: 'spark' },
  { id: 'five-demonstrated', name: 'Warming up', description: 'Five skills demonstrated independently.', icon: 'star' },
  { id: 'first-retained', name: 'It stuck', description: 'A skill retained a week after demonstrating it.', icon: 'trophy' },
  { id: 'basics-terminal', name: 'Shell basics', description: 'Every terminal fundamental demonstrated.', icon: 'terminal' },
  { id: 'basics-keyboard', name: 'Keyboard basics', description: 'Every keyboard fundamental demonstrated.', icon: 'keys' },
  { id: 'basics-trackpad', name: 'Trackpad basics', description: 'Every trackpad fundamental demonstrated.', icon: 'keys' },
  { id: 'basics-infra', name: 'Rack reader', description: 'Every infrastructure fundamental demonstrated.', icon: 'rack' },
  { id: 'basics-soc', name: 'Analyst basics', description: 'Every SOC fundamental demonstrated.', icon: 'shield' },
  { id: 'basics-python', name: 'Pythonista', description: 'Every Python fundamental demonstrated.', icon: 'keys' },
  { id: 'basics-sql', name: 'Query writer', description: 'Every SQL fundamental demonstrated.', icon: 'keys' },
  { id: 'all-tracks', name: 'Every track', description: 'At least one skill demonstrated on every track.', icon: 'compass' },
  { id: 'four-shells', name: 'Polyglot shell', description: 'The same skill demonstrated on all four shell profiles.', icon: 'globe' },
  { id: 'two-desktops', name: 'Switch hitter', description: 'A skill demonstrated on two different desktop platforms.', icon: 'globe' },
];

const SHELLS: readonly ProfileId[] = ['linux-bash', 'macos-zsh', 'windows-pwsh', 'windows-cmd'];
const DESKTOPS: readonly ProfileId[] = ['macos', 'windows11', 'gnome', 'kde'];

export function earnedBadges(records: readonly ReviewRecord[], skills: readonly SkillMeta[]): Badge[] {
  const byId = new Map(skills.map((s) => [s.id, s]));
  const demo = records.filter((r) => r.state === 'demonstrated' || r.state === 'retained');
  const demoSkills = new Set(demo.map((r) => r.skillId));
  const progress = trackProgress(records, skills);
  const earned = new Set<string>();

  if (demo.length > 0) earned.add('first-success');
  if (demoSkills.size >= 5) earned.add('five-demonstrated');
  if (records.some((r) => r.state === 'retained')) earned.add('first-retained');
  for (const p of progress) {
    if (p.basicsTotal > 0 && p.basicsDone >= p.basicsTotal) earned.add(`basics-${p.track}`);
  }
  if (progress.every((p) => p.total === 0 || p.demonstrated > 0)) earned.add('all-tracks');

  const profilesBySkill = new Map<SkillId, Set<ProfileId>>();
  for (const r of demo) profilesBySkill.set(r.skillId, new Set([...(profilesBySkill.get(r.skillId) ?? []), r.profile]));
  for (const [id, profiles] of profilesBySkill) {
    const meta = byId.get(id);
    if (!meta) continue;
    if (SHELLS.every((s) => profiles.has(s))) earned.add('four-shells');
    if (DESKTOPS.filter((d) => profiles.has(d)).length >= 2) earned.add('two-desktops');
  }
  return BADGES.filter((b) => earned.has(b.id));
}

export interface ProgressSummary {
  xp: number;
  level: LevelInfo;
  tracks: TrackProgress[];
  badges: Badge[];
}

export function summarize(records: readonly ReviewRecord[], skills: readonly SkillMeta[]): ProgressSummary {
  const xp = totalXp(records);
  return { xp, level: levelFor(xp), tracks: trackProgress(records, skills), badges: earnedBadges(records, skills) };
}

/** What changed between two summaries: used for celebration toasts. */
export function diffSummaries(before: ProgressSummary, after: ProgressSummary): { leveledUp: LevelInfo | null; newBadges: Badge[]; xpGained: number } {
  const beforeIds = new Set(before.badges.map((b) => b.id));
  return {
    leveledUp: after.level.level > before.level.level ? after.level : null,
    newBadges: after.badges.filter((b) => !beforeIds.has(b.id)),
    xpGained: after.xp - before.xp,
  };
}
