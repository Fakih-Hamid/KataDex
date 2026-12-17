<div align="center">

<img src="public/favicon.svg" width="72" alt="KataDex logo">

# KataDex

**Look it up. Try it. Make it stick.**<br>
Terminal, shortcuts, Python, SQL, infrastructure and SOC, practised hands-on in the browser. Nothing runs on your machine.

### [▶ Play it in your browser](https://fakih-hamid.github.io/KataDex/)

![react](https://img.shields.io/badge/React-19-149eca)
![typescript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![ci](https://github.com/Fakih-Hamid/KataDex/actions/workflows/ci.yml/badge.svg)
![tests](https://img.shields.io/badge/tests-6591%20unit%20%2B%2084%20e2e-2ea44f)
![backend](https://img.shields.io/badge/backend-none-1c1a17)
![license](https://img.shields.io/badge/license-MIT-lightgrey)

<img src="docs/images/home.png" width="860" alt="The map: one Play button and every level">

</div>

## What you practise

One path of 90 short katas. Press **Play**: you type real commands, press real shortcuts, write real code and work
real consoles. Every tool is a simulator written for the app, so a mistake costs nothing.

| World | Practise | Simulated |
|---|---|---|
| **Terminal** | files, text, pipes, scripts, processes, network, Git, packages | Bash · zsh · PowerShell · cmd, with a live folder tree |
| **Keyboard & trackpad** | terminal line editing, code editor (palette, multi-cursor, refactoring), browser DevTools, vim, tmux, windows and workspaces, productivity gestures | macOS · Windows 11 · GNOME · KDE desktops |
| **Python** | values, strings, lists, loops, functions, dicts, comprehensions, tracebacks | step-by-step run with frames, objects and shared references |
| **SQL** | SELECT, WHERE, ORDER BY, GROUP BY, JOIN, NULL, writes and transactions, CTEs | "how it ran": every stage of the query with its rows |
| **Infrastructure** | racks, cabling, VLANs, Active Directory, a Linux server, backups | a fictional `lab.example` estate |
| **SOC** | alert triage, identities, endpoint, network traces, reported email | an analyst console with evidence and a UTC timeline |

The **Dex** is the quick list: every command, shortcut, gesture and keyword on one page. Search takes plain words,
in English or French: *go up one folder*, *rows without a match*, *où tourne mon serveur de fichiers*.

<p align="center">
  <img src="docs/images/python.png" width="860" alt="Python lab: two names, one list">
</p>
<p align="center">
  <img src="docs/images/sql.png" width="860" alt="SQL lab: a LEFT JOIN pads unmatched rows with NULL">
</p>

## Run it

Nothing to install: open the [live version](https://fakih-hamid.github.io/KataDex/). To run it yourself, Node 22.6 or newer:

```bash
git clone https://github.com/Fakih-Hamid/KataDex.git
cd KataDex
npm ci
npm run dev
```

Open http://localhost:5173 and press **Play**. It works on a phone too.

## Inside

```
src/engine/terminal/   shell parser and interpreter, a simulated file system, six command families
src/engine/input/      desktops, editors, browser and gestures for four platforms
src/engine/python/     a Python 3 subset: parser, tree-walking interpreter, execution trace
src/engine/sql/        a SQLite-flavoured SQL subset: parser, executor, per-stage trace
src/engine/infra/      the fictional lab: rack, network, directory, consoles
src/engine/soc/        cases, drills, evidence and grading
src/app/               React UI: katas, the map, the Dex, review
src/content/           skills as data: answers, sources, intents, review scenarios
```

Engines are pure TypeScript: no clock, no randomness (seeded variants), no network. Every view derives from the
same event trace the grader reads. About 105,000 lines.

```bash
npm run check            # types, unit tests, content, privacy scan, build
npm run test:e2e         # Playwright journeys, desktop and phone
npm run report:coverage  # writes docs/COVERAGE.md
```

## Privacy and safety

- A static site: no backend, no accounts, no analytics, no remote fonts.
- What you type is parsed by the simulators and never executed: no `eval`, no real shell, interpreter or database.
- Progress stays in your browser's local storage; one button wipes it.
- The published build carries a strict Content Security Policy (`connect-src 'none'`).
- All data is fictional: user `user`, host `lab`, domain `lab.example`, documentation IP ranges.

See [SECURITY.md](SECURITY.md) to report a problem.

## License

[MIT](LICENSE). Vendor documentation is cited, not copied.
