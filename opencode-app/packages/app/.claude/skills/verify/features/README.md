# Canvas verification map

This directory is the maintained source for verifying the user-facing behavior of the OpenCode Dev Canvas surface and its headless engine. Read this index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- Launch an isolated instance from the repository root with `bun --cwd packages/app .claude/skills/verify/scripts/verify.ts start`.
- Use the printed `appUrl`/`verify.ts url` value for every navigation; the app strips `auth_token` from the location and keeps the credential in memory.
- Wait for `.canvas-root[data-phase="ready"]` before driving any Canvas control.
- Run `bun --cwd packages/app .claude/skills/verify/scripts/verify.ts doctor` and require every check to print `ok`.
- Never drive the installed desktop app, the shared backend on `4096`, or the shared app server on `4444`.
- For headless checks, run tests from `packages/plugin-canvas`, not from the repository root.

## Driving conventions

- Start every recipe from the isolated baseline state unless its preconditions say otherwise.
- Prefer the stable selectors and accessible names listed in the matching feature file over pixel coordinates or DOM position.
- Use the OpenCode Code Mode browser tools (`tools.browser.*`) for UI features and `bun test` for the headless engine.
- Treat every command and script literally. Preserve selector names, button labels, and required waits.
- Wait for real state (`data-phase`, `data-active`, `.canvas-save-label` starting with `Saved`, layer/component counts) rather than relying only on a fixed sleep.
- Do not call internal Canvas setters, engine endpoints, or test-only APIs from a UI recipe.
- Restore or delete only documents created in the isolated instance. Do not remove proof artifacts during cleanup.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes a screenshot with app identity visible, an ARIA snapshot, and a DOM/state readback JSON.
- When `tools.browser.screenshot` reports `Screenshot needs a visible tab`, capture the window with `packages/app/.claude/skills/verify/scripts/capture-window.ps1`; the PNG must show the OpenCode shell and the `127.0.0.1:4445/canvas` address bar.
- Mutation proof must come from a read-only second view: re-navigate with a fresh `verify.ts url` and inspect the persisted layer/component state, or reopen storage through a second headless engine.
- Record the feature id and entry point in every artifact file or its state JSON.
- Capture headless command stdout, stderr, and exit code; require `0 fail`.
- Report an unreachable path with the attempted action and unmet precondition. Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with <harness>` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command or script and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Canvas image fills](./canvas-image-fills.md) covers placing an image layer, switching the image fill mode, saving, and proving the mode persists after reload.
- [Canvas components](./canvas-components.md) covers creating a component from a rectangle, placing an instance, detaching it back to a frame, and confirming component counts and design-panel type.
- [Canvas headless engine](./canvas-headless.md) covers the server-side engine driven through `bun test`: snapshots, per-session documents, image fills, components, invalid commands, concurrency, and release/damaged-document handling.
