# Authoring a skill and a lesson

Content is data. A new scenario that reuses existing engine actions is a content change only.
Everything is validated by Zod (`src/content/schema.ts`) in `npm run check:content` and in unit tests.

## 1. A skill (what people search for, try and review)

Skills live in `src/content/skills/<track>.json`:

```json
{
  "track": "terminal",
  "skills": [
    {
      "id": "terminal.nav.parent",
      "track": "terminal",
      "moduleIds": ["02"],
      "title": "Go up one folder",
      "formalTerm": "Parent directory",
      "fundamental": true,
      "intents": {
        "en": ["go up one folder", "go to the parent folder", "leave this folder"],
        "fr": ["remonter d'un dossier", "dossier parent"],
        "syntax": ["cd ..", "Set-Location .."],
        "aliases": ["sl ..", "chdir .."]
      },
      "disambiguation": "parent folder, not the previous location or undo",
      "answers": [
        {
          "profile": "linux-bash",
          "answer": "cd ..",
          "effect": "Moves the shell's current directory to the parent of where you are.",
          "tokens": [
            { "token": "cd", "meaning": "change directory" },
            { "token": "..", "meaning": "the parent directory" }
          ],
          "beforeAfter": { "kind": "tree", "before": "/home/user/Documents", "after": "/home/user" },
          "why": {
            "idea": "Relative paths are read from where you are, so you never retype the whole path.",
            "origin": "Early Unix moved chdir into the shell itself because a child process changing directory did not affect its parent (Ritchie, 1979).",
            "mistake": "Typing `cd..` without a space: Bash looks for a command named `cd..`."
          },
          "tryScene": { "engine": "terminal", "scenarioId": "term-02-parent-a" },
          "verification": "simulated-verified",
          "sources": [
            { "title": "Bash builtins", "url": "https://www.gnu.org/software/bash/manual/html_node/Bourne-Shell-Builtins.html", "claim": "cd changes the current directory; `..` is the parent." }
          ]
        }
      ],
      "reviewScenarios": [
        { "engine": "terminal", "scenarioId": "term-02-parent-a", "evidence": "observed" },
        { "engine": "terminal", "scenarioId": "term-02-parent-b", "evidence": "observed" },
        { "engine": "terminal", "scenarioId": "term-02-parent-c", "evidence": "observed" }
      ],
      "related": ["terminal.nav.enter"]
    }
  ]
}
```

Rules:
- One answer per applicable profile. If a profile has no equivalent, add an answer with `unsupported` explaining the closest workflow; never manufacture an equivalent.
- `verification` is honest: `simulated-verified` needs a matching golden test; `partial-simulation` lists what is omitted in the engine's profile metadata; `demonstration` is a documented replay; `unverified` is excluded from the "verified" counts.
- `why.origin` only states what a cited source says. If the origin is unclear, say so.
- A skill is playable only with at least three `reviewScenarios`, including one common confusion.

## 2. A platform variant without duplicating the lesson

Add another entry to `answers` with a different `profile`. The lesson's `profiles` array lists which profiles it supports; the UI offers a switch and reuses the same steps.

## 3. A lesson (the full teaching sequence)

`src/content/lessons/<id>.json` with steps in this order: `problem` → `decode` (points at an answer) → `predict` (choices with feedback) → `act` (a scenario) → `explain` (origin, sources) → `independent` (fresh scenarios, model hidden) → `compare` (other profiles). See `src/content/lessons/terminal-02-navigate.json`.

## 4. A scenario

Scenarios are typed objects in the engine's `scenarios.ts` (`src/engine/<engine>/scenarios.ts`). Each has a stable ID, the start fixture, the goal in plain words, three hints (conceptual, partial, worked) and a grading rule. Variants come from a template and a seed, never from `Math.random()`.

## 5. Checks

```bash
npm run check:content
npm run test
npm run report:coverage
```
