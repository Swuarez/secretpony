# Canvas components

Canvas components let a user turn a selected layer into a named component, place instances from the `COMPONENTS` list, and detach an instance back into a plain frame while the component list instance count and design-panel type update immediately.

## Sub-features

- `component-create` creates a component from the selected rectangle through `Create component`; the component appears in the `COMPONENTS` list with instance count `0` and shows the `Component created` notice.
- `component-place` clicks a component row to place an instance; the instance count increments to `1`, a new layer row is added, the selection is an `INSTANCE`, and `Detach instance` appears.
- `component-detach` detaches the selected instance; the design panel `Type` flips from `INSTANCE` to `FRAME`, the component instance count returns to `0`, and `Detach instance` disappears.

## How to get to it (user POV)

- Draw a shape with the `Rectangle` tool in the top toolbar.
- Choose `Create component` in the top toolbar or in the `COMPONENTS` panel header.
- Click the component row in the `COMPONENTS` list to place an instance.
- With the instance selected, open the design panel and choose `Detach instance`.

## Driving it with OpenCode browser tools

Preconditions:

- An isolated instance is running and `bun --cwd packages/app .claude/skills/verify/scripts/verify.ts doctor` reports `ok` for every check.
- The active tab is on the authenticated URL from `bun --cwd packages/app .claude/skills/verify/scripts/verify.ts url`, with `.canvas-root[data-phase="ready"]` present.
- The document is fresh and has no component named `Rectangle` (use a fresh isolated instance or click `[aria-label="New document"]`).

- **Draw a rectangle.** Click the `Rectangle` tool button, then dispatch pointer events across the canvas surface. Run `tools.browser.evaluate({ tabID, script })`:

  ```js
  (async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const waitFor = async (fn, ms = 8000) => {
      const t = performance.now()
      while (performance.now() - t < ms) {
        const value = fn()
        if (value) return value
        await sleep(100)
      }
      return null
    }
    const rectButton = document.querySelector('.canvas-top-toolbar [aria-label="Rectangle"]')
    if (!rectButton) return JSON.stringify({ error: "no Rectangle toolbar button" })
    rectButton.click()
    await sleep(200)
    const canvas = document.querySelector("canvas.canvas-surface")
    const rect = canvas.getBoundingClientRect()
    const x0 = rect.left + 30
    const y0 = rect.top + 30
    const x1 = x0 + 120
    const y1 = y0 + 90
    const before = [...document.querySelectorAll(".canvas-layer-list .canvas-row-main")].map((e) => e.textContent.trim())
    const fire = (type, x, y) =>
      canvas.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          pointerId: 1,
          pointerType: "mouse",
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
        }),
      )
    fire("pointerdown", x0, y0)
    fire("pointermove", (x0 + x1) / 2, (y0 + y1) / 2)
    fire("pointermove", x1, y1)
    fire("pointerup", x1, y1)
    await waitFor(() => document.querySelectorAll(".canvas-layer-list .canvas-row-main").length > before.length)
    await sleep(400)
    return JSON.stringify({
      before,
      layers: [...document.querySelectorAll(".canvas-layer-list .canvas-row-main")].map((e) => e.textContent.trim()),
      selected: [...document.querySelectorAll('.canvas-layer-row[data-selected="true"] .canvas-layer-main')].map((e) => e.textContent.trim()),
      notice: document.querySelector(".canvas-notice")?.textContent ?? null,
    })
  })()
  ```

  Observable result: the layer list gains a `Rectangle` row and the selected row is `Rectangle`.
- **Create component and place instance.** Click the top toolbar `Create component` button, wait for a component row, read its count, then click the component row and wait for the layer count to grow. Run `tools.browser.evaluate({ tabID, script })`:

  ```js
  (async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const waitFor = async (fn, ms = 8000) => {
      const t = performance.now()
      while (performance.now() - t < ms) {
        const value = fn()
        if (value) return value
        await sleep(100)
      }
      return null
    }
    const create = document.querySelector('.canvas-top-toolbar [aria-label="Create component"]')
    if (!create) return JSON.stringify({ error: "no Create component toolbar button" })
    create.click()
    await waitFor(() => document.querySelectorAll(".canvas-component-list .canvas-row-main").length > 0)
    await sleep(300)
    const readComponents = () =>
      [...document.querySelectorAll(".canvas-component-list .canvas-row")].map((row) => ({
        name: row.querySelector(".canvas-row-main")?.textContent.trim(),
        instances: row.querySelector(".canvas-row-meta")?.textContent.trim(),
      }))
    const listBefore = readComponents()
    const layersBefore = [...document.querySelectorAll(".canvas-layer-list .canvas-row-main")].map((e) => e.textContent.trim())
    const notice = document.querySelector(".canvas-notice")?.textContent ?? null
    document.querySelector(".canvas-component-list .canvas-row-main").click()
    await waitFor(() => document.querySelectorAll(".canvas-layer-list .canvas-row-main").length > layersBefore.length)
    await sleep(400)
    return JSON.stringify({
      notice,
      listBefore,
      listAfter: readComponents(),
      layersBefore,
      layersAfter: [...document.querySelectorAll(".canvas-layer-list .canvas-row-main")].map((e) => e.textContent.trim()),
      selected: [...document.querySelectorAll('.canvas-layer-row[data-selected="true"] .canvas-layer-main')].map((e) => e.textContent.trim()),
      designType: [...document.querySelectorAll(".canvas-prop-static")].map((e) => e.textContent.trim()),
      detachVisible: [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Detach instance"),
    })
  })()
  ```

  Observable result: `notice` is `Component created`; `listBefore` is `[{ name: "Rectangle", instances: "0" }]`; `listAfter` is `[{ name: "Rectangle", instances: "1" }]`; `layersAfter` has more rows than `layersBefore`; `designType` is `["TypeINSTANCE"]`; `detachVisible` is `true`.
- **Detach instance.** Click the `Detach instance` button and wait for the design panel type to change to `FRAME`. Run `tools.browser.evaluate({ tabID, script })`:

  ```js
  (async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const read = () => ({
      designType: [...document.querySelectorAll(".canvas-prop-static")].map((e) => e.textContent.trim()),
      components: [...document.querySelectorAll(".canvas-component-list .canvas-row")].map((row) => ({
        name: row.querySelector(".canvas-row-main")?.textContent.trim(),
        instances: row.querySelector(".canvas-row-meta")?.textContent.trim(),
      })),
      detachVisible: [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Detach instance"),
    })
    const before = read()
    const detach = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Detach instance")
    if (!detach) return JSON.stringify({ error: "no Detach instance button", before })
    detach.click()
    const t = performance.now()
    while (performance.now() - t < 8000) {
      if ([...document.querySelectorAll(".canvas-prop-static")].some((e) => e.textContent.includes("FRAME"))) break
      await sleep(100)
    }
    await sleep(500)
    const t2 = performance.now()
    while (performance.now() - t2 < 8000) {
      const save = document.querySelector(".canvas-save-label")?.textContent ?? ""
      if (save.startsWith("Saved")) break
      await sleep(150)
    }
    return JSON.stringify({
      before,
      after: read(),
      save: document.querySelector(".canvas-save-label")?.textContent ?? null,
    })
  })()
  ```

  Observable result: `before.designType` is `["TypeINSTANCE"]`; `after.designType` is `["TypeFRAME"]` immediately; `before.components` has `instances: "1"` and `after.components` has `instances: "0"`; `after.detachVisible` is `false`; `save` starts with `Saved`.
- **Capture proof.** Save under `packages/app/.claude/skills/verify/artifacts/canvas-components/`:
  - Save the detach before/after JSON as `detach-transition.json`.
  - Save the post-detach DOM readback JSON (`feature`, `entry`, `href`, `title`, `phase`, `componentList`, `layers`, `selected`, `designType`, `detachVisible`, `saveLabel`) as `after-detach.state.json`.
  - Capture `tools.browser.snapshot({ tabID, depth: 20 })` as `after-detach.aria.txt` while the window is visible.
  - Screenshot command from the repository root:

    ```powershell
    powershell -NoProfile -ExecutionPolicy Bypass -File packages/app/.claude/skills/verify/scripts/capture-window.ps1 -Path packages/app/.claude/skills/verify/artifacts/canvas-components/after-detach.png
    ```

    The PNG shows the OpenCode shell, the `127.0.0.1:4445/canvas` address bar, the `COMPONENTS` row `Rectangle` with count `0`, the layer tree, and the rectangle in the viewport.
- **Reload check (optional persistence readback).** Navigate to a fresh authenticated URL from `verify.ts url`, wait for ready, and assert the `COMPONENTS` list still contains `Rectangle` with instance count `0`. Save the returned state as `after-reload.state.json` if this step is claimed.

## Gotchas

- Component creation adds wrapper/component rows in the layer tree, so all rows may be named `Rectangle`. Compare row counts and selection state instead of assuming a single `Rectangle` row.
- Clicking the component row in `COMPONENTS` places an instance as a side effect. Do not click it while only inspecting the list.
- `Detach instance` exists only while an `INSTANCE` is selected. If the button is missing, inspect `designType` and select the instance layer row first.
- The detach panel refresh relies on the Canvas store revision counter; after clicking detach, wait for `TypeFRAME` in `.canvas-prop-static` and do not accept a stale `TypeINSTANCE` label as success.
- The `Component created` notice auto-dismisses after a few seconds; read it in the same script as the create click, or rely on the component list row as durable proof.
- In the narrow Review pane the right design panel can be clipped from the screenshot while remaining in the DOM. Use `.canvas-prop-static` readback for the `INSTANCE` → `FRAME` transition.
- The screenshot helper raises the shared OpenCode Dev window for 600 ms to capture; it does not restart or close it. Call it only after the Canvas state you want to prove is already on screen.
- As with image fills, the app strips `auth_token`; use `verify.ts url` for any reload rather than `location.reload()`.
