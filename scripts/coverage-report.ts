/**
 * Derive module coverage from the manifest, the skills and the engine tests; write docs/COVERAGE.md.
 * Usage: npm run report:coverage   (node --experimental-strip-types scripts/coverage-report.ts)
 * Module ↔ skill links are derived from each skill's `moduleIds`; the manifest's `skillIds` stay empty.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { manifest as manifestSchema, skillsFile as skillsFileSchema, type Skill } from '../src/content/schema.ts';
import { deriveCoverage, renderCoverageMarkdown, renderTotals } from './lib/coverage.ts';
import { listFiles, loadJsonDir, loadJsonFile, repoRoot } from './lib/fs-utils.ts';

const root = repoRoot();
const manifestLoad = loadJsonFile(root, 'src/content/manifest/manifest.json');
if (!manifestLoad.file) {
  console.error(`ERROR src/content/manifest/manifest.json: ${manifestLoad.error ? manifestLoad.error.message : 'missing'}`);
  process.exit(1);
}
const manifestParsed = manifestSchema.safeParse(manifestLoad.file.data);
if (!manifestParsed.success) {
  console.error(`ERROR src/content/manifest/manifest.json: ${manifestParsed.error.message}`);
  process.exit(1);
}

const skills: Skill[] = [];
const skillLoad = loadJsonDir(root, 'src/content/skills');
if (skillLoad.missingDir) console.log('warn  src/content/skills: directory does not exist yet; every module is reported as planned');
for (const e of skillLoad.errors) console.log(`warn  ${e.path}: invalid JSON, skipped (${e.message})`);
for (const f of skillLoad.files) {
  const parsed = skillsFileSchema.safeParse(f.data);
  if (parsed.success) skills.push(...parsed.data.skills);
  else console.log(`warn  ${f.path}: does not match the schema, skipped (run npm run check:content)`);
}

const testFiles = listFiles(root, 'src/engine', /\.test\.tsx?$/);
const report = deriveCoverage(manifestParsed.data, skills, testFiles);

mkdirSync(join(root, 'docs'), { recursive: true });
writeFileSync(join(root, 'docs', 'COVERAGE.md'), `${renderCoverageMarkdown(report)}\n`);
console.log(renderTotals(report));
console.log('wrote docs/COVERAGE.md');
