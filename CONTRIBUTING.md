# Contributing to KataDex

KataDex is a static, privacy-preserving practice environment. Everything runs in the browser against
deterministic simulators and synthetic fixtures. Contributions that add a lesson, a scenario variant, a platform
answer or a verified source are the most valuable.

## Set up

```bash
npm ci
npm run dev          # http://localhost:5173
npm run check        # typecheck, unit tests, content check, privacy check, build
npm run test:e2e     # Playwright journeys (needs `npx playwright install chromium` once)
```

## Where things live

See `docs/ARCHITECTURE.md`. In short: engines in `src/engine/*` are pure TypeScript; content is JSON in
`src/content/*` validated by Zod; UI in `src/app/*`; checks in `scripts/*`.

## Adding content

Read `docs/AUTHORING.md`. A skill needs: English intents (French ones welcome in `intents.fr`), one answer per
applicable profile with `verification` and sources, at least three review scenarios including one common confusion.
A lesson needs problem → decode → predict → act → explain → independent → compare.

Never invent an origin, a creator, a date or an acronym expansion. If the source is unreachable, mark the claim
`unverified`; it is then excluded from the "verified" counts in `docs/COVERAGE.md`.

## Privacy rules for fixtures

Account `user`, host `lab`, domain `lab.example`, documentation IP ranges (192.0.2.0/24, 198.51.100.0/24,
203.0.113.0/24). No real names, handles, emails, hostnames, local paths, tokens or Git identities anywhere,
including tests, snapshots and screenshots. `npm run check:privacy` scans the tree with generic patterns.
Screenshots for documentation come only from disposable demo profiles with metadata stripped.

## Verification labels

| Label | Meaning |
| --- | --- |
| Simulated and verified | A golden test reproduces a reviewed transcript for the declared scope. |
| Partial simulation | The engine models the behaviour; omitted behaviour is listed in the profile metadata. |
| Demonstration | A documented replay on synthetic data (infrastructure consoles, SOC cases). |
| Unverified | Reconstructed from documentation without a reference machine; under editorial review. |

Do not promote a label without the matching test or reference capture.

## Profile test matrix

Every terminal skill is tested on the four shell profiles; every keyboard/trackpad skill on the four desktop
profiles. `npm run check:content` warns when a profile has neither an answer nor an explicit `unsupported` note.

| Profile | OS / shell | Prompt | Home | Case rule |
| --- | --- | --- | --- | --- |
| linux-bash | Linux, Bash 5 | `/abs/path$ ` | `/home/user` | sensitive |
| macos-zsh | macOS, zsh 5.9 | `user@lab Documents % ` | `/Users/user` | insensitive, case-preserving |
| windows-pwsh | Windows 11, PowerShell 7 | `PS C:\Users\user> ` | `C:\Users\user` | insensitive |
| windows-cmd | Windows 11, cmd.exe | `C:\Users\user>` | `C:\Users\user` | insensitive |
| macos / windows11 / gnome / kde | desktop profiles for keyboard and trackpad | — | — | — |

Manual hardware checks (real trackpads, remapped keys, reserved shortcuts) are recorded per profile as verified,
untested or unsupported in the binding/gesture metadata. Automated browser tests never validate a physical gesture.

## Usability test tasks (for a study, not for claims)

Run these with a participant who has not seen the app. Record whether they find the action by intent, reach the
working exercise, and recover their place. Do not report user performance without a study.

1. "You are in a folder and want to go to the one above it. Find how, in the terminal of your choice."
2. "Select just the previous word in a text editor on macOS, without the mouse."
3. "Show all your open windows on Windows 11 with the trackpad."
4. "Where does the file server run in the lab, and on which date?"
5. "Three alerts on FILE-01: how many changes actually happened?"
6. "Start a five-minute review and stop after the second exercise. Then find the exercise again."
7. "Switch the terminal to PowerShell and redo the navigation exercise without losing your progress."
8. "Use the app with the keyboard only for tasks 1 and 4."
9. "Open the app on a phone-sized window and complete task 1."

## Pull requests

Keep the four layers separate (parsing, simulation, teaching feedback, rendering). Add or update tests next to
the code. Run `npm run check` and `npm run report:coverage`; commit the regenerated `docs/COVERAGE.md`.
