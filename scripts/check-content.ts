/**
 * Validate every content file against the Zod schemas and cross-check references.
 * Usage: npm run check:content   (node --experimental-strip-types scripts/check-content.ts)
 * Exit 1 on errors; warnings (including missing skill files) do not fail the run.
 */
import { checkContent, formatReport, type LoadedFile } from './lib/content-checks.ts';
import { loadJsonDir, loadJsonFile, repoRoot } from './lib/fs-utils.ts';

const root = repoRoot();
const manifest = loadJsonFile(root, 'src/content/manifest/manifest.json');
const skills = loadJsonDir(root, 'src/content/skills');
const lessons = loadJsonDir(root, 'src/content/lessons');

const preErrors: string[] = [];
const preWarnings: string[] = [];
if (manifest.error) preErrors.push(`ERROR ${manifest.error.path}: invalid JSON (${manifest.error.message})`);
for (const e of [...skills.errors, ...lessons.errors]) preErrors.push(`ERROR ${e.path}: invalid JSON (${e.message})`);
if (skills.missingDir) preWarnings.push('warn  src/content/skills: directory does not exist yet');
if (lessons.missingDir) preWarnings.push('warn  src/content/lessons: directory does not exist yet');

const result = checkContent({
  manifest: manifest.file,
  skillFiles: skills.files as LoadedFile[],
  lessonFiles: lessons.files as LoadedFile[],
});

for (const line of preErrors) console.log(line);
for (const line of preWarnings) console.log(line);
console.log(formatReport(result));

if (preErrors.length > 0 || result.errors.length > 0) process.exit(1);
