#!/usr/bin/env node
/**
 * Repeatable privacy audit of the working tree and the release build.
 * Usage: npm run check:privacy
 * Reports `path:line  category` only — never the matched text — and exits 1 if anything is found.
 * Patterns are generic (see scripts/lib/privacy-patterns.mjs); components of this machine's own
 * path are derived at runtime so no personal detail is embedded in the repository.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BINARY_EXTENSIONS,
  IMAGE_EXTENSIONS,
  SELF_FILES,
  SKIP_DIRS,
  buildMatchers,
  devPathSegments,
  isBinary,
  scanText,
} from './lib/privacy-patterns.mjs';

const GITIGNORE_HAS_DS_STORE = (() => {
  try {
    return readFileSync(new URL('../.gitignore', import.meta.url), 'utf8').split(/\r?\n/).some((l) => l.trim() === '.DS_Store');
  } catch {
    return false;
  }
})();

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let username = '';
try {
  username = userInfo().username;
} catch {
  username = '';
}
// On a CI runner the checkout path (/home/runner/work/…) belongs to the machine, not to a person: its segments
// ("runner", "work") are ordinary words and would flag clean code. The personal-path check is for local machines.
const onCi = process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true';
const devSegments = onCi ? [] : devPathSegments({ cwd: root, homedir: homedir(), username, repoName: basename(root) });
const matchers = buildMatchers({ devSegments });

const findings = [];
const report = (rel, line, category) => findings.push({ rel, line, category });

function walk(absDir, insideDist) {
  for (const name of readdirSync(absDir).sort()) {
    const abs = join(absDir, name);
    const rel = relative(root, abs).split('\\').join('/');
    const st = statSync(abs);
    if (st.isDirectory()) {
      if (name === 'dist') {
        // Release build: only source maps are checked here (the bundle itself is derived from src).
        if (existsSync(abs)) walk(abs, true);
        continue;
      }
      if (SKIP_DIRS.has(name)) continue;
      walk(abs, insideDist);
      continue;
    }
    if (name === '.DS_Store') {
      // Finder recreates these locally; .gitignore keeps them out of the repo. Only a shipped copy is a leak.
      if (insideDist || !GITIGNORE_HAS_DS_STORE) report(rel, 0, 'ds-store');
      continue;
    }
    if (insideDist) {
      if (name.endsWith('.map')) report(rel, 0, 'source-map');
      continue;
    }
    if (SELF_FILES.has(rel)) continue;
    const ext = extname(name).toLowerCase();
    if (IMAGE_EXTENSIONS.has(ext)) {
      if (rel.startsWith('public/') && st.size > 0) report(rel, 0, 'image-review');
      continue;
    }
    if (BINARY_EXTENSIONS.has(ext)) continue;
    const buffer = readFileSync(abs);
    if (isBinary(buffer)) continue;
    for (const f of scanText(buffer.toString('utf8'), matchers)) report(rel, f.line, f.category);
  }
}

walk(root, false);

findings.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : a.line - b.line));
for (const f of findings) console.log(`${f.rel}${f.line > 0 ? `:${f.line}` : ''}  ${f.category}`);
const categories = [...new Set(findings.map((f) => f.category))].sort();
console.log(`privacy check: ${findings.length} finding(s)${categories.length > 0 ? ` in categories ${categories.join(', ')}` : ''}`);
if (findings.length > 0) process.exit(1);
