# UI contract for destination panes

Each destination UI lives in its own folder (`src/app/terminal`, `src/app/input`, `src/app/infra`, `src/app/soc`)
and exports:

1. **`<XPane route={...} active={bool} scene={SceneRequest | null} />`** — the destination's full working area
   (header context bar, lesson/explorer, scene). Panes stay mounted while hidden (the shell toggles `hidden`),
   so in-memory exercise state survives switching destinations. When `scene` changes (by `nonce`), the pane
   opens that scenario beside/over its current exercise **without discarding the current exercise**, and offers
   "Back to the previous exercise".
2. **`<XExercise {...ExerciseProps} />`** — one playable scene (see `src/app/state/contracts.ts`). Used by the
   pane, by the search drawer's "Try it here" and by the review session. It must:
   - show the goal, the stateful scene, learning controls (Reset, hints, Show the answer) **outside** the simulated app;
   - in `independent` mode keep the model/answer hidden until requested, and call `onAssisted()` when a hint,
     the answer or a reference lookup is opened;
   - call `onResult()` with an `AttemptReport` when the objective is reached or the learner submits a final answer;
     never grade a literal string; a successful unrelated action leaves the objective pending;
   - keep key handling inside the focused exercise (no global listeners), respect Tab, provide an on-screen
     alternative for any chord/gesture, and announce submitted results through one live region;
   - honour `--motion` (reduced motion) and keep text cues beyond colour.

The shell provides, through `useAppState()` (`src/app/state/AppState.tsx`):
- `prefs` (`shellProfile`, `desktopProfile`, `layout`, `inputDevice`), `setPref`;
- `pinned`, `togglePin(skillId)`;
- `recordAttempt(report)` (wired to the review scheduler; ignores `free` mode);
- `openReference(skillId, profile?)` to open the reference drawer, `openScene(sceneRequest)`;
- `today` (date-only string, read once per session).

All strings come from `src/content/ui/strings.en.ts`; add keys there rather than hard-coding text in components.
Styling: CSS Modules + the variables in `src/styles/tokens.css`; shared components in `src/app/common`.
