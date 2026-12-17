/** Small filesystem helpers for the repository scripts (Node only, no bundler). */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repository root: two levels above scripts/lib. */
export function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

export interface JsonLoad {
  path: string;
  data: unknown;
}

export interface JsonLoadError {
  path: string;
  message: string;
}

/** Load every *.json file in a directory. A missing directory yields an empty list (not an error). */
export function loadJsonDir(root: string, dir: string): { files: JsonLoad[]; errors: JsonLoadError[]; missingDir: boolean } {
  const abs = join(root, dir);
  if (!existsSync(abs)) return { files: [], errors: [], missingDir: true };
  const files: JsonLoad[] = [];
  const errors: JsonLoadError[] = [];
  for (const name of readdirSync(abs).filter((n) => n.endsWith('.json')).sort()) {
    const rel = `${dir}/${name}`;
    try {
      files.push({ path: rel, data: JSON.parse(readFileSync(join(abs, name), 'utf8')) });
    } catch (e) {
      errors.push({ path: rel, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return { files, errors, missingDir: false };
}

export function loadJsonFile(root: string, rel: string): { file: JsonLoad | null; error: JsonLoadError | null } {
  const abs = join(root, rel);
  if (!existsSync(abs)) return { file: null, error: null };
  try {
    return { file: { path: rel, data: JSON.parse(readFileSync(abs, 'utf8')) }, error: null };
  } catch (e) {
    return { file: null, error: { path: rel, message: e instanceof Error ? e.message : String(e) } };
  }
}

/** Recursively list files under `dir` whose name matches `pattern`, as root-relative paths. */
export function listFiles(root: string, dir: string, pattern: RegExp): string[] {
  const out: string[] = [];
  const walk = (abs: string) => {
    if (!existsSync(abs)) return;
    for (const name of readdirSync(abs).sort()) {
      const child = join(abs, name);
      const st = statSync(child);
      if (st.isDirectory()) walk(child);
      else if (pattern.test(name)) out.push(relative(root, child).split('\\').join('/'));
    }
  };
  walk(join(root, dir));
  return out;
}
