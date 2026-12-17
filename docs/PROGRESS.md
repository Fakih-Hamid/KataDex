# Progress log

Milestone record for the first local build. Dates are build dates, not release dates.

## 2025-12-14 — first milestone, validated locally

Done:
- Shell: header with logo, destination navigation, bilingual intent search (English and French, accents ignored,
  typo tolerance, honest "no match" with suggestions, disambiguation of homonyms), reference drawer with profile
  tabs, pinned essentials, lesson map, progress page.
- Review: scheduler with intervals 1/3/7/14/30/60 days, four knowledge states, budgets, filters, refresher after
  absence, session takeaway. Storage namespaced `katadex:v1:*` with in-memory fallback.
- Gamification: XP for demonstrated and retained skills, ten levels, badges, per-track rings; celebration toasts.
- Engines: terminal (four shells, 287 tests, golden transcript), input (keyboard/trackpad, four desktops),
  infrastructure lab (consoles, missions, drills), SOC (query language, timeline, scoping, grading), search,
  review, progress.
- Content: skills for all five tracks, lessons for terminal 02 and 11, keyboard K03, trackpad G07, infra I10,
  SOC S01. Checks: content, privacy, coverage report.
- Design: dark vivid theme, per-destination accents, inline SVG logo and icons, realistic simulated windows.

- Destinations wired: terminal (xterm.js window + live tree, 8-step lesson, accessible mode), keyboard/trackpad
  (on-screen keyboard, editor window, mini desktop with gesture demos), infrastructure (rack/network/virtualization
  SVGs, consoles, guided tour, audit mission), SOC (queue, evidence table, timeline, notebook).
- The Dex quick index, the connected mission, the riso-print visual identity (seal logo, favicon).
- End-to-end: Playwright journeys for shell, SOC, terminal (real xterm typing), input, infra, Dex, mission, on
  desktop and mobile viewports; no page-level horizontal scroll anywhere.

- Content breadth: 240 skills. Terminal 137 (help, files, paths, find, streams, env, text, PowerShell objects,
  permissions, processes, services and logs, network, ssh, http and checksums, archives, git, packages, scripting,
  docker, data), keyboard 62, trackpad and mouse 27, infrastructure and SOC 14. Every answer cites a vendor or
  standards page; answers that could not be checked are labelled unverified.
- Home screen with one numbered path; the Dex quick index with one-word verification tags.
- Search: plain words match both command names and everyday requests; a 20-case ranking guard runs on the real
  catalogue.

Not done (honest list):
- Most modules are reference-only: 26 are playable, 7 are still planned; see docs/COVERAGE.md.
- Hardware gestures are documented, not validated by automated tests.

## Practice pass (all entries playable)
- Every one of the 240 skills is playable: at least three exercises each, on every profile where it has an answer.
- Terminal: shell language (pipes, redirections with permission checks, chaining, variables, globs, control flow,
  PowerShell expressions, cmd `for`/`set /a`), a simulated world (permissions, processes, services, logs, disk,
  network for lab.example, ssh, git, packages, containers, archives), nano/Notepad editors, six command families.
  537 of 548 answers are replayed verbatim by a test; the other 11 are key-based (↑) or have no equivalent.
- Keyboard and trackpad: a simulated desktop per platform (macOS, Windows 11, GNOME, KDE) with editor, terminal,
  browser, file manager, windows, workspaces and gestures; 273 exercises.
- Kata flow everywhere: the tool fills the screen, one-line challenges chain, explanations are pop-ins.
- Game path: Home has one Play button to the next level and a map of 52 levels; Continue at the end of a kata.
- Infrastructure and SOC finished: all 24 modules play as katas (#/infra/kata/<id>, #/soc/kata/<id>).
  Infra 32 skills (Active Directory console for lab.example, WEB-01 in the real terminal simulator, name services,
  storage, continuity, handover); SOC 29 skills (alert triage, identities, endpoint, network traces, email report)
  in a simulated analyst console. The map has one level per module: 74 levels.
- All 70 curriculum modules are playable; 288 skills.

## Code labs (Python and SQL)

- New destination **Code** with two tracks: Python (P01–P08, 38 skills) and SQL (Q01–Q08, 33 skills).
- Python: a pure TypeScript interpreter for a teaching subset of Python 3 with an execution trace; the lab draws
  frames, objects and shared references step by step, and explains tracebacks in one sentence. Classes
  (single inheritance, `super()`, special methods) are drawn as class and instance boxes; `import` covers
  `math`, `random` (seeded, reproducible), `string`, `collections` (Counter, defaultdict, deque) and
  `itertools`; other modules raise `ModuleNotFoundError`, and I/O modules (os, sys, time…) stop the run.
- SQL: a SQLite-flavoured engine with a per-stage trace (FROM, JOIN, WHERE, GROUP BY, HAVING, ORDER BY, LIMIT,
  writes and transactions) over a fictional help-desk database. Joins cover INNER, LEFT, RIGHT, FULL and CROSS;
  SELECTs combine with UNION, UNION ALL, INTERSECT and EXCEPT (one pipeline stage per operator).
- 86 modules, 359 skills, 90 levels on the map; all playable.

## Keyboard and trackpad refocus (entry-level IT audience)

- Removed what a CS student already knows: typing symbols, caret basics, select all, undo/redo, cut/copy/paste,
  save, find, new/close tab or window, quit, switch apps, show desktop, minimise/maximise, lock, screenshot, emoji,
  zoom, address bar, reload, back/forward, private window, tab switching, rename, parent folder (38 keyboard
  skills), and the pointer basics of the trackpad track (20 skills: clicks, scrolling, drag, zoom, rotate…).
- Kept: terminal line editing (K01), editing by word (K02), window management and launcher (K09), keyboard-only
  navigation and hidden files (K10), reopen a closed tab (K06); trackpad window overview, App Exposé, show desktop,
  lost windows (G01) and workspaces, app swipe, notification centre (G02).
- Added 43 developer skills, all playable (3 exercises each, every desktop profile): code editor — find your way,
  multi-cursor and line edits, navigate and refactor (K03–K05, VS Code default keybindings from the official
  sheets, in a generic "Code editor" app); Chrome DevTools (K06); vim survival including the git commit editor
  (K07); tmux prefix, windows, panes, detach/attach, copy mode (K08). vim and tmux run in an ssh session to the
  lab server inside the simulated terminal.
- 82 modules (10 keyboard, 2 trackpad), 344 skills, 83 levels on the map; all playable.
