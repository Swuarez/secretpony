---
name: verify
description: Launch and drive an isolated OpenCode Dev app to verify the Canvas route (image fills, components, editable layers) on Windows, plus the server-side headless Canvas engine through bun tests. Use when validating Canvas changes or reproducing a Canvas UI bug without touching the installed desktop app or the developer's shared dev servers.
---

# Verify OpenCode Dev Canvas

This package (`packages/app`) owns the Canvas route at `/canvas`. The verification surface is the OpenCode browser running the app against an isolated backend and Vite dev server, plus the `@opencode/plugin-canvas` headless engine tests. The feature map lives in [features/README.md](./features/README.md).

Never restart, stop or modify the installed OpenCode Dev app, the shared backend on `4096`, or the shared app dev server on `4444`. All UI verification runs in a disposable instance created by the helper below. The helper only stops the PIDs it recorded.

## Launch

Run from the repository root (`opencode-app`):

```powershell
bun --cwd packages/app .claude/skills/verify/scripts/verify.ts start
```

The helper creates disposable XDG directories under `%TEMP%\opencode-canvas-verify\run`, generates a random `OPENCODE_PASSWORD`, and starts:

- Backend: `bun run --cwd packages/cli src/index.ts serve --port 4106`
- App: `bun run --cwd packages/app dev -- --port 4445 --strictPort` with `NODE_ENV=development` and `VITE_OPENCODE_SERVER_HOST=127.0.0.1`, `VITE_OPENCODE_SERVER_PORT=4106`

It writes `%TEMP%\opencode-canvas-verify\state.json`, prints the state JSON and prints `app url: ...` with an `auth_token`. The defaults can be overridden with `CANVAS_VERIFY_BACKEND_PORT`, `CANVAS_VERIFY_APP_PORT`, and `CANVAS_VERIFY_STATE`.

Ready means the Canvas route is usable, not merely that the processes answer:

1. Navigate a browser tab to the URL printed by `start` (or `verify.ts url`).
2. Wait until `document.querySelector('.canvas-root')?.getAttribute('data-phase') === 'ready'`.
3. The first cold Vite load can take 30-60 seconds while dependencies are optimized. Navigate/evaluate calls may time out while the page is still loading; check `tools.browser.tabs.list({})` before retrying.
4. The app removes `auth_token` from the address bar after load and keeps the credential in memory. Navigating to plain `/canvas` or calling `location.reload()` shows **Connect to a server**. To reload the document, navigate again to the URL from `bun --cwd packages/app .claude/skills/verify/scripts/verify.ts url`.

Teardown is `bun --cwd packages/app .claude/skills/verify/scripts/verify.ts stop` (see Cleanup).

## Doctor

Run this first whenever the instance looks wrong:

```powershell
bun --cwd packages/app .claude/skills/verify/scripts/verify.ts doctor
```

It checks that the recorded backend and app processes are alive, that the backend `/api/info` answers with the recorded pid and URL, and that the app serves `/canvas` with `id="root"`. All checks must print `ok`. It does not check Canvas WASM ready state; after navigating, wait for `.canvas-root[data-phase="ready"]`.

If `doctor` fails, inspect `%TEMP%\opencode-canvas-verify\run\logs\backend.log` and `app.log`, then `verify.ts stop` and `start` again. Never kill processes by name.

## Drive

Get the authenticated URL any time with:

```powershell
bun --cwd packages/app .claude/skills/verify/scripts/verify.ts url
```

Use the OpenCode Code Mode browser tools against that URL:

- `tools.browser.tabs.list({})` to find the tab. Reuse the tab id for all calls.
- `tools.browser.navigate({ tabID, url })` to load or reload the authenticated Canvas route.
- `tools.browser.evaluate({ tabID, script })` with an async function that waits on real DOM state and returns `JSON.stringify(...)`. Page-side `setTimeout`/`requestAnimationFrame` are available inside the evaluated script, unlike the Code Mode wrapper.
- `tools.browser.snapshot({ tabID, depth: 20 })` for the accessibility tree after the window is visible.
- `tools.browser.screenshot({ tabID })` when the desktop reports a visible tab. If it fails with `Screenshot needs a visible tab`, use `capture-window.ps1` under Evidence.

Stable handles on the Canvas route:

| Handle | Purpose |
| --- | --- |
| `.canvas-root[data-phase="ready"]` | Canvas finished booting and loading its document |
| `canvas.canvas-surface` | Drawing surface for pointer events; get its rect with `getBoundingClientRect()` |
| `.canvas-top-toolbar [aria-label="Rectangle"]` | Rectangle tool button |
| `.canvas-top-toolbar [aria-label="Place image"]` | Opens the hidden image file input |
| `.canvas-top-toolbar [aria-label="Create component"]` | Creates a component from the selection |
| `.canvas-layer-list .canvas-row-main` | Visible layer rows; selection uses `.canvas-layer-row[data-selected="true"] .canvas-layer-main` |
| `.canvas-component-list .canvas-row-main` | Component row; click to place an instance |
| `.canvas-component-list .canvas-row-meta` | Instance count for that component |
| `.canvas-prop-static` | Design panel `Type` row (for example `TypeINSTANCE` or `TypeFRAME`) |
| `.canvas-fill-mode` | Image fill mode buttons (`Fill`, `Fit`, `Crop`, `Tile`); active one has `data-active="true"` |
| `button` with text `Detach instance` | Detaches the selected instance |
| `.canvas-notice` | Toast notice (`Component created`, errors) |
| `.canvas-save-label` | Save status (`Saving…`, `Saved`, `Saved · size · time`) |
| `[aria-label="New document"]`, `[aria-label="Delete document"]` | Document actions; delete confirms through `window.confirm` |

Drive user paths through DOM events on these handles (`.click()`, input `change`, `PointerEvent` on the canvas). Do not call internal Canvas setters or engine endpoints directly. Wait for the observable state after each action rather than fixed sleeps alone; wait for `.canvas-save-label` to start with `Saved` before navigating away.

The exact recipes for the mapped features are in [features/canvas-image-fills.md](./features/canvas-image-fills.md), [features/canvas-components.md](./features/canvas-components.md), and [features/canvas-headless.md](./features/canvas-headless.md).

## Evidence

Write artifacts under `packages/app/.claude/skills/verify/artifacts/<feature-id>/`. Capture the action and the resulting state, not just the final screen:

- **Screenshot with app identity visible.** When `tools.browser.screenshot` succeeds, use it. When it fails because the desktop tab is not visible in this environment, run from the repository root:

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File packages/app/.claude/skills/verify/scripts/capture-window.ps1 -Path packages/app/.claude/skills/verify/artifacts/<feature-id>/<name>.png
  ```

  The helper finds the visible window whose title contains `OpenCode`, restores it, raises it topmost for 600 ms, captures its window rectangle to the PNG, then clears topmost. It never restarts or closes the app. The screenshot should show the OpenCode shell and the `127.0.0.1:4445/canvas` address bar alongside the Canvas state.
- **ARIA snapshot.** Call `tools.browser.snapshot({ tabID, depth: 20 })` while the OpenCode window is visible (after the screenshot helper has raised it) and save the content as `<name>.aria.txt`. A minimized window can return only a sparse root tree.
- **State readback JSON.** Run `tools.browser.evaluate` and save the returned JSON with feature id, entry point, `location.href`, `document.title`, phase, layer rows, selection, design type, component counts, and active image-fill mode. This preserves state that the narrow split-pane layout may hide off-screen.
- **Second view / mutation proof.** For image fills and components, wait for save, navigate again to the fresh `verify.ts url`, wait for ready, select the same layer, and assert the state persisted. For components, capture the before-detach `TypeINSTANCE` and after-detach `TypeFRAME` readback. For headless, the tests reopen storage through a second engine and assert the result.
- **Headless proof.** Capture the full test stdout and exit code in `artifacts/canvas-headless/test-output.txt`.

Do not weaken a journey to make it pass. If a selector or state does not appear, report the attempted action, command and unmet precondition in the matching feature's Gotchas.

## Cleanup

From the repository root:

```powershell
bun --cwd packages/app .claude/skills/verify/scripts/verify.ts stop
```

Stop only kills the backend/app trees recorded in `state.json`, removes `state.json` and the temporary run directory (`%TEMP%\opencode-canvas-verify\run`), and keeps `packages/app/.claude/skills/verify/artifacts`. Confirm the proof still exists after stop:

```powershell
Get-ChildItem -Recurse 'packages/app/.claude/skills/verify/artifacts' -File | Select-Object FullName,Length
```

The isolated instance starts from an empty data directory. If a run creates documents inside it, they disappear with the temporary run directory on stop. Do not use document deletion against any non-isolated instance of the app.

## Helpers

- `scripts/verify.ts` — `start`, `doctor`, `url`, `stop` commands described above. Run it with `bun --cwd packages/app .claude/skills/verify/scripts/verify.ts <command>` from the repository root.
- `scripts/capture-window.ps1` — Windows window capture fallback used for proof screenshots. Invoke with `-Path <png>` as shown under Evidence.
