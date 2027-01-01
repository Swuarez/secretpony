# Canvas headless engine

The Canvas headless engine runs the same `Canvas.Action` commands as the browser Canvas inside the plugin when no browser is attached. It gives each session its own document, persists it through plugin storage, supports image fills and components, and turns failures into typed `canvas.error` Effects instead of crashing.

## Sub-features

- `headless-snapshot` returns a snapshot accepted by `Canvas.Snapshot` for a fresh session document with `documentId` `headless:<sessionID>`, one page, one page node, and a clean `Untitled` status.
- `headless-image-place` places a new image layer when no target layer is selected, with an `image` fill and the requested `scale_mode` (`fit`).
- `headless-session-isolation` keeps separate documents and storage keys for separate session IDs.
- `headless-image-fill` places an image fill on a rectangle, switches `scale_mode` through `fill.set`, and retains the switched mode after release and reopen.
- `headless-components` creates and lists a component, places an instance (`INSTANCE`), detaches it back to `FRAME`, and updates instance counts.
- `headless-invalid-command` fails an invalid `fill.set` with `[canvas.error]` and leaves the document usable.
- `headless-concurrency` serializes concurrent commands so all created layers persist after reopen.
- `headless-release-forget` forgets the stored document when `release(sessionID, true)` is called; `release(sessionID, false)` retains it.
- `headless-damaged-storage` reports a damaged stored document as a `[canvas.error]` failure rather than crashing.

## How to get to it (user POV)

- Use the Canvas plugin from a session when the browser Canvas is not attached: Canvas actions go to the headless engine backed by session storage key `canvas.headless.<sessionID>`.
- From the command line, verify the engine from `packages/plugin-canvas` with `bun test`.
- The covering suite is [packages/plugin-canvas/test/headless.test.ts](../../../../../plugin-canvas/test/headless.test.ts).

## Driving it with bun test

Preconditions:

- Dependencies are installed and `bun` is available.
- The FigCraft WASM artifacts are present at `packages/app/src/canvas/pkg/figcraft_canvas_engine*.{js,wasm}`; the headless engine loads them relative to the plugin package.
- The working directory is `packages/plugin-canvas` (do not run tests from the repository root).

- **Run the focused engine suite.** From `packages/plugin-canvas`, run:

  ```powershell
  bun test test/headless.test.ts
  ```

  Observable result: exit code `0`, output reports `9 pass`, `0 fail`, `32 expect() calls` across `1 file`. The tests use `bun:test` and the real WASM engine; the only test double is an in-memory `StorageDomain` at the plugin storage boundary.
- **Save the proof artifact.** From `packages/plugin-canvas`, run:

  ```powershell
  cmd /c "bun test > ..\app\.claude\skills\verify\artifacts\canvas-headless\test-output.txt 2>&1"
  ```

  Observable result: the file contains the Bun version, `9 pass`, `0 fail`, `32 expect() calls`, and the test file summary. Record the command's exit code as `0`.
- **Read the schema and isolation results.** The snapshot test decodes the returned object with `Schema.decodeUnknownSync(Canvas.Snapshot)` and asserts `documentId` is `headless:ses_canvas_headless`, `layerCount` is `1`, `pages` has length `1`, `status.document` is `Untitled`, and `status.dirty` is `false`. The isolation test asserts a second session's snapshot has `layerCount: 1`, its layers do not contain `OnlyMine`, and storage has key `canvas.headless.ses_canvas_other`.
- **Read the image fill persistence result.** The image-fill test creates a 200×100 rectangle, calls `image.place` with `target`, sees `scale_mode: "fill"`, calls `fill.set` with `scale_mode: "fit"`, then releases with `release(false)` and opens a second engine over the captured storage values. `node.get` on the second engine still reports `scale_mode: "fit"`.
- **Read the component result.** The components test creates component `Box` (`instances: 0`), places one instance (`instances: 1`, node type `INSTANCE`), calls `component.detach`, and sees `instances: 0` and node type `FRAME`.
- **Read the failure and concurrency results.** The invalid-command test asserts `Exit.isFailure` and that `String(failed.cause)` contains `[canvas.error]`, while the original node remains readable and present in `layers`. The concurrency test runs three `node.create` calls through `Promise.all`, releases with `release(false)`, reopens a second engine, and sees `Alpha`, `Beta`, and `Gamma` in the persisted layers (page nodes filtered out).
- **Read the release and damaged-storage results.** The forget test sees the storage key removed after `release(true)` and a fresh `snapshot.layerCount` of `1`. The damaged-storage test seeds `canvas.headless.ses_canvas_headless` with invalid document bytes and expects a failure whose cause contains `[canvas.error]`.

## Gotchas

- Run from `packages/plugin-canvas` (or use the package working directory). Running `bun test` from the repository root is blocked by the repo's test guard and does not reach this suite.
- The headless engine loads `../../app/src/canvas/pkg/figcraft_canvas_engine*.{js,wasm}` relative to the plugin package. This is verified for the repo/dev Bun layout; a packaged desktop layout is not verified by this test.
- Layer trees include the page node (`type: "page"`). A fresh document reports `layerCount: 1`; filter `node.type !== "page"` when counting real layers.
- `release(sessionID, false)` keeps the stored document for reopen; `release(sessionID, true)` removes `canvas.headless.<sessionID>`. To prove persistence, reopen from the first storage map's cloned values, not from an empty map.
- Invalid commands fail through the Effect error channel, not a thrown exception. Assert with `Exit.isFailure` and check `String(failed.cause)` for `[canvas.error]`.
- On Windows the Bun PowerShell wrapper may surface a stderr `RemoteException` line when capturing output; use the `cmd /c` redirect shown above for a clean `test-output.txt`, and trust the pass count plus exit code.
- Tests run against an in-memory `StorageDomain`; do not add browser servers, real filesystem storage, or duplicate coverage in the app e2e suite for the same behavior.
