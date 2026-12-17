/**
 * SOC drills — registry, grader, table filter and timeline. Pure: no DOM, no clock, no randomness.
 * Data lives in `drillsets/sXX.ts`, one file per curriculum module.
 */
import type { AttemptOutcome, GradeResult } from '../shared/types.ts';
import type { Drill, DrillMisconception, DrillRow, DrillSet, DrillTable, EvidenceSet } from './drill-types.ts';
import { parseIso, toUtc } from './time.ts';
import { S01 } from './drillsets/s01.ts';
import { S02 } from './drillsets/s02.ts';
import { S03 } from './drillsets/s03.ts';
import { S04 } from './drillsets/s04.ts';
import { S05 } from './drillsets/s05.ts';
import { S06 } from './drillsets/s06.ts';
import { S07 } from './drillsets/s07.ts';
import { S08 } from './drillsets/s08.ts';
import { S09 } from './drillsets/s09.ts';
import { S10 } from './drillsets/s10.ts';
import { S11 } from './drillsets/s11.ts';
import { S12 } from './drillsets/s12.ts';

export * from './drill-types.ts';
export { evidenceFromCase } from './drill-case.ts';

const SETS: readonly DrillSet[] = [S01, S02, S03, S04, S05, S06, S07, S08, S09, S10, S11, S12];

export const DRILLS: readonly Drill[] = SETS.flatMap((s) => s.drills);

const EVIDENCE = new Map<string, EvidenceSet>();
for (const s of SETS) for (const e of s.evidence) if (!EVIDENCE.has(e.id)) EVIDENCE.set(e.id, e);

export function getDrill(id: string): Drill | undefined {
  return DRILLS.find((d) => d.id === id);
}

export function isDrillId(id: string): boolean {
  return getDrill(id) !== undefined;
}

export function getEvidence(id: string): EvidenceSet | undefined {
  return EVIDENCE.get(id);
}

export function listEvidenceIds(): string[] {
  return [...EVIDENCE.keys()];
}

/** Drills of a skill, in data order (variants a, b, c…). */
export function drillsForSkill(skillId: string, moduleId?: string): Drill[] {
  return DRILLS.filter((d) => d.skillId === skillId && (moduleId === undefined || d.moduleId === moduleId));
}

export function drillsForModule(moduleId: string): Drill[] {
  return DRILLS.filter((d) => d.moduleId === moduleId);
}

/** Every id the learner can select in an evidence set: alert ids and row ids. */
export function selectableIds(e: EvidenceSet): string[] {
  return [...(e.alerts ?? []).map((a) => a.id), ...e.tables.flatMap((t) => t.rows.map((r) => r.id))];
}

// ---------------------------------------------------------------------------------------------------------
// Grading

export interface DrillGrade extends GradeResult {
  drillId: string;
  correct: boolean;
  misconception?: DrillMisconception;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((x) => sb.has(x));
}

function outcome(ok: boolean, assisted: boolean | undefined): AttemptOutcome {
  if (!ok) return 'missed';
  return assisted ? 'assisted' : 'success';
}

/**
 * Grade one answer. `answer` is the selection (pick), the full sequence (order) or one option id (choose).
 * A wrong answer that matches a trap returns its misconception code and one-sentence note.
 */
export function gradeDrill(d: Drill, answer: readonly string[], ctx: { assisted?: boolean } = {}): DrillGrade {
  const picked = answer.map((x) => x.trim()).filter((x) => x.length > 0);
  const base = { skillId: d.skillId, drillId: d.id };
  const ok = (explanation: string): DrillGrade => ({ ...base, outcome: outcome(true, ctx.assisted), correct: true, explanation, methodDemonstrated: true });
  const miss = (explanation: string, code?: DrillMisconception): DrillGrade => {
    const g: DrillGrade = { ...base, outcome: 'missed', correct: false, explanation, methodDemonstrated: false };
    if (code) g.misconception = code;
    return g;
  };
  const ask = d.ask;
  switch (ask.kind) {
    case 'pick': {
      if (picked.length !== ask.count) return miss(ask.count === 1 ? 'Pick one item.' : `Pick ${String(ask.count)} items.`);
      if (ask.answers.some((set) => sameSet(set, picked))) return ok(d.success);
      const trap = (ask.traps ?? []).find((t) => t.ids.some((id) => picked.includes(id)));
      return trap ? miss(trap.note, trap.code) : miss(d.confusion);
    }
    case 'order': {
      if (picked.length !== ask.items.length) return miss('Order every item.');
      if (picked.every((x, i) => x === ask.answer[i])) return ok(d.success);
      const trap = (ask.traps ?? []).find((t) => t.sequence.length === picked.length && t.sequence.every((x, i) => x === picked[i]));
      return trap ? miss(trap.note, trap.code) : miss(d.confusion);
    }
    case 'choose': {
      const choice = picked[0];
      if (choice === undefined) return miss('Choose one answer.');
      if (ask.answer.includes(choice)) return ok(d.success);
      const trap = (ask.traps ?? []).find((t) => t.ids.includes(choice));
      return trap ? miss(trap.note, trap.code) : miss(d.confusion);
    }
  }
}

/** The reference answer of a drill (first accepted selection / sequence / option). */
export function referenceAnswer(d: Drill): string[] {
  const ask = d.ask;
  if (ask.kind === 'pick') return [...(ask.answers[0] ?? [])];
  if (ask.kind === 'order') return [...ask.answer];
  return ask.answer[0] !== undefined ? [ask.answer[0]] : [];
}

/** A typical wrong answer for each trap: the trap ids (pick, choose) or sequence (order). */
export function trapAnswers(d: Drill): { answer: string[]; code: DrillMisconception }[] {
  const ask = d.ask;
  if (ask.kind === 'order') return (ask.traps ?? []).map((t) => ({ answer: [...t.sequence], code: t.code }));
  if (ask.kind === 'choose') return (ask.traps ?? []).map((t) => ({ answer: [t.ids[0] ?? ''], code: t.code }));
  const right = ask.answers[0] ?? [];
  return (ask.traps ?? []).map((t) => {
    const trapId = t.ids[0] ?? '';
    // Keep the selection size: replace the last right item by the trap item.
    const sel = ask.count === 1 ? [trapId] : [...right.slice(0, ask.count - 1), trapId];
    return { answer: sel, code: t.code };
  });
}

// ---------------------------------------------------------------------------------------------------------
// Filter: `field = value`, `field != value`, `field ~ text`, `field >= 08:30`, clauses joined by `and`.
// Anything without an operator is a free-text search across every cell.

export interface FilterResult {
  rows: readonly DrillRow[];
  error: string | null;
}

const CLAUSE_RE = /^\s*([A-Za-z_][\w.-]*)\s*(!=|>=|<=|=|>|<|~)\s*(.+?)\s*$/;

function unquote(v: string): string {
  return v.replace(/^["'](.*)["']$/, '$1');
}

function columnKey(table: DrillTable, name: string): string | null {
  const n = name.toLowerCase();
  const col = table.columns.find((c) => c.key.toLowerCase() === n || c.label.toLowerCase() === n);
  return col ? col.key : null;
}

function compareCell(cell: string, value: string): number {
  // Time of day (`08:30`): compare with the cell's UTC time when the cell is a timestamp.
  if (/^\d{2}:\d{2}$/.test(value)) {
    const utc = toUtc(cell);
    if (utc) return utc.slice(11, 16).localeCompare(value);
  }
  const a = parseIso(cell);
  const b = parseIso(value);
  if (a && b) return a.epochMs - b.epochMs;
  const na = Number(cell);
  const nb = Number(value);
  if (cell.trim() !== '' && value.trim() !== '' && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return cell.toLowerCase().localeCompare(value.toLowerCase());
}

export function filterRows(table: DrillTable, query: string): FilterResult {
  const q = query.trim();
  if (q === '') return { rows: table.rows, error: null };
  const clauses = q.split(/\s+and\s+/i);
  const tests: ((r: DrillRow) => boolean)[] = [];
  for (const clause of clauses) {
    const m = CLAUSE_RE.exec(clause);
    if (!m) {
      const text = unquote(clause.trim()).toLowerCase();
      tests.push((r) => Object.values(r.cells).some((v) => v.toLowerCase().includes(text)) || r.id.toLowerCase() === text);
      continue;
    }
    const [, field = '', op = '=', raw = ''] = m;
    const key = columnKey(table, field);
    if (key === null) return { rows: table.rows, error: `Unknown field "${field}". Fields: ${table.columns.map((c) => c.label).join(', ')}.` };
    const value = unquote(raw);
    tests.push((r) => {
      const cell = r.cells[key] ?? '';
      switch (op) {
        case '=':
          return cell.toLowerCase() === value.toLowerCase();
        case '!=':
          return cell.toLowerCase() !== value.toLowerCase();
        case '~':
          return cell.toLowerCase().includes(value.toLowerCase());
        case '>=':
          return compareCell(cell, value) >= 0;
        case '<=':
          return compareCell(cell, value) <= 0;
        case '>':
          return compareCell(cell, value) > 0;
        default:
          return compareCell(cell, value) < 0;
      }
    });
  }
  return { rows: table.rows.filter((r) => tests.every((t) => t(r))), error: null };
}

// ---------------------------------------------------------------------------------------------------------
// Timeline: every row with a timestamp, normalised to UTC (original string kept), sources interleaved.

export interface TimelineEntry {
  rowId: string;
  tableId: string;
  tableTitle: string;
  original: string;
  /** Canonical UTC, or null when the value cannot be read. */
  utc: string | null;
  summary: string;
}

export function timelineOf(e: EvidenceSet): TimelineEntry[] {
  const out: (TimelineEntry & { ms: number | null; n: number })[] = [];
  let n = 0;
  for (const t of e.tables) {
    if (!t.timeKey) continue;
    const timeKey = t.timeKey;
    for (const r of t.rows) {
      const original = r.cells[timeKey] ?? '';
      const p = parseIso(original);
      const summary = t.columns
        .filter((c) => c.key !== timeKey)
        .slice(0, 6)
        .map((c) => r.cells[c.key] ?? '')
        .filter((v) => v !== '' && v !== '—')
        .join(' · ');
      out.push({ rowId: r.id, tableId: t.id, tableTitle: t.title, original, utc: p ? toUtc(original) : null, summary, ms: p ? p.epochMs : null, n: n++ });
    }
  }
  out.sort((a, b) => (a.ms === null ? (b.ms === null ? a.n - b.n : 1) : b.ms === null ? -1 : a.ms - b.ms || a.n - b.n));
  return out.map(({ ms: _ms, n: _n, ...rest }) => rest);
}
