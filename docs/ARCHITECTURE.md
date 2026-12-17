# KataDex architecture and conventions

KataDex is a static React + strict TypeScript + Vite application. No backend, no accounts, no analytics,
no remote fonts, no external AI. Everything the learner does runs in a deterministic simulator in the browser.

## Layers

```
src/config/        product identity (name, taglines). One shared configuration.
src/content/       typed content: Zod schemas, curriculum manifest, skills (searchable answers), lessons, fixtures, UI strings
src/engine/        pure TypeScript simulators and evaluators. No DOM, no React, no Date.now(), no Math.random() without a seed.
  shared/          types shared by every engine (ProfileId, SemanticEvent, GradeResult…)
  terminal/        virtual filesystem, parser, shell adapters (bash, zsh, cmd.exe, PowerShell 7), scenarios, grading
  input/           keyboard: editor model + chords per desktop profile; trackpad: desktop model + gestures; layouts;
                   world/: the simulated computer (editor, terminal with vim and tmux, browser with DevTools, files, code editor)
  infra/           fictional rack/network/virtualisation/services graph, validator, filters, audit mission evaluator
  soc/             synthetic alert queue, records, clocks, query operations, case evaluator, variants
  search/          intent index built from skills, normalisation, deterministic ranking
  review/          local review scheduler, minimal records, storage adapter with graceful fallback
src/app/           React UI. Routes, shell, one folder per destination. CSS Modules + shared CSS variables.
scripts/           check-content, coverage-report, privacy-check (run with Node, no bundler)
e2e/               Playwright journeys
docs/              architecture, progress, coverage report, authoring guide
```

**Rule:** parsing, simulation, teaching feedback and rendering are separate. A new scenario that uses existing
actions must be a content change only.

## Engine contract

Every engine exposes:

- `createX(scenario, options)` → immutable initial state.
- `step(state, action)` → `StepResult<State, Event>` = `{ state, events }`. Events are an ordered **semantic trace**
  (`SemanticEvent` in `src/engine/shared/types.ts`). Every view (terminal transcript, directory tree, desktop,
  rack, replay, grading) derives from the same trace. A replay never re-executes the action.
- `grade(scenario, stateBefore, stateAfter, trace, context)` → `GradeResult`. Grade the resulting state and the
  requested skill, never a literal string. Alternatives count. `context.assisted` is set by the UI when a hint,
  the model answer, or a reference lookup happened inside the active challenge.
- Scenarios are typed objects exported from `scenarios.ts` in the engine folder, with stable string IDs,
  and at least three distinct solvable variants per skill where the brief requires it (including one common confusion).
  Variants may be generated from a template with a **seed** (`seed: number`) — deterministic, never `Math.random()`.

Time is always an input: functions receive `now`/`today` as parameters. Date-only fields are `YYYY-MM-DD` strings.

## Identifiers

- Skill IDs: `track.area.name`, lowercase, dots and dashes only, e.g. `terminal.nav.parent`, `keyboard.select.word-back`,
  `trackpad.windows.overview`, `infra.locate.service-host`, `soc.concept.event-alert-case`.
- Scenario IDs: `<engine>-<module>-<slug>-<variant>`, e.g. `term-02-parent-a`.
- Module IDs: `01`–`30`, `K01`–`K10`, `G01`–`G02`, `P01`–`P08`, `Q01`–`Q08`, `I01`–`I12`, `S01`–`S12`.
  Scenario IDs are stable once published (they are stored in review records): when modules are renumbered,
  existing scenarios keep their ID (e.g. `kbd-k07-kill-end-a` now belongs to K01) and the module comes from the skill.
- Profiles: shell `linux-bash | macos-zsh | windows-pwsh | windows-cmd`; desktop `macos | windows11 | gnome | kde`;
  `infra-lab`, `soc-lab`.

## Content

- `src/content/schema.ts` holds the Zod schemas. Skills live in `src/content/skills/<track>.json` (one file per track,
  shape `skillsFile`). Lessons in `src/content/lessons/<id>.json`. The manifest in `src/content/manifest/manifest.json`.
- UI language is **English**. All learner-facing strings in components come from `src/content/ui/strings.en.ts`
  (one flat object) so a locale can be added later. Command spellings, option names and shell output are never translated.
- The intent index is **bilingual**: `intents.en` is primary; `intents.fr` keeps the brief's French example queries working.
  Search is accent-insensitive and tolerant to typos; it preserves punctuation and case for syntax matches.
- Every reference answer carries `verification` and `sources`. Never invent a creator, date, acronym expansion or anecdote.
  If origin is unclear say so.

## Privacy contract (fixtures)

- Account `user`, host `lab`, domain `lab.example`, homes `/home/user`, `/Users/user`, `C:\Users\user`.
- Folders: Documents (notes.txt), Photos (lac.jpg), Reports, "My notes" (a name with a space), Archive.
- No real names, handles, emails, hosts, local paths, tokens, Git identities. `scripts/privacy-check.mjs` scans the tree.

## Persistence

Only `src/engine/review/storage.ts` touches `localStorage`, under the `katadex:` prefix, versioned.
Stored: public IDs, date-only review fields, interval step, evidence status, last variant ID, coarse outcome or
misconception code, pinned skill IDs, explicit preferences. Never: queries, typed text, command history, gesture traces.
Storage may be unavailable: everything must work in memory.

## Testing

- Vitest, colocated `*.test.ts` next to the code. Engines must have golden tests from the brief's transcripts.
- UI tests opt into jsdom with `// @vitest-environment jsdom` at the top of the file.
- Playwright journeys in `e2e/`. Run `npm run check` before declaring a milestone done.

## Accessibility and motion

Keyboard access to everything, visible focus, text cues beyond colour, screen-reader announcements for submitted
results (one live region per exercise), no global key capture (key handling stays inside the focused exercise),
reduced motion honoured via `--motion`. One marker moves between stable rows in ~200 ms.
