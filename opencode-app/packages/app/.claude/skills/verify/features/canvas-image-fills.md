# Canvas image fills

Canvas image fills let a user place an image layer from the toolbar, see the image fill controls in the design panel, switch the fill scaling mode, and keep that mode after reloading the document.

## Sub-features

- `image-place` places a PNG from the `Place image` toolbar button as a new image-fill layer without a target layer selected.
- `image-fill-modes` shows `Image fill` modes `Fill`, `Fit`, `Crop`, and `Tile`, with the active mode marked `data-active="true"` and `Fill` active immediately after placement.
- `image-scale-mode` switches the selected image layer to `Fit` and updates the active button and canvas render.
- `image-persist` saves the document and restores the selected layer and active `Fit` mode after a fresh authenticated navigation/reload.

## How to get to it (user POV)

- Open `/canvas` in OpenCode Dev, then choose the `Place image` button in the top toolbar and pick a PNG file.
- Select the placed image layer in the `LAYERS` list and use the `Image fill` mode buttons (`Fill`, `Fit`, `Crop`, `Tile`) in the design panel on the right.
- Reload the Canvas document to confirm the saved mode is still selected.

## Driving it with OpenCode browser tools

Preconditions:

- An isolated instance is running and `bun --cwd packages/app .claude/skills/verify/scripts/verify.ts doctor` reports `ok` for every check.
- The active tab is on the authenticated URL from `bun --cwd packages/app .claude/skills/verify/scripts/verify.ts url`, and `.canvas-root[data-phase="ready"]` is present.
- The document has no existing layer named `verify-fill` (use a fresh isolated instance, or click `[aria-label="New document"]` first).

- **Load the route.** Navigate the tab to the authenticated URL and wait for Canvas ready. Run `tools.browser.navigate({ tabID, url })`, then `tools.browser.evaluate({ tabID, script })` with an async wait for `.canvas-root[data-phase="ready"]`. The wait resolves and the page no longer shows `Loading Canvas…`.
- **Place image.** Click the `Place image` toolbar button while capturing the hidden file input, assign a generated PNG as `File`, and dispatch `change`. Run this script through `tools.browser.evaluate({ tabID, script })`:

  ```js
  (async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const waitFor = async (fn, ms = 12000) => {
      const t = performance.now()
      while (performance.now() - t < ms) {
        const value = fn()
        if (value) return value
        await sleep(100)
      }
      return null
    }
    await waitFor(() => document.querySelector(".canvas-root")?.getAttribute("data-phase") === "ready")
    const c = document.createElement("canvas")
    c.width = 160
    c.height = 100
    const ctx = c.getContext("2d")
    const grad = ctx.createLinearGradient(0, 0, 160, 100)
    grad.addColorStop(0, "#f97316")
    grad.addColorStop(1, "#2563eb")
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 160, 100)
    ctx.fillStyle = "#ffffff"
    ctx.beginPath()
    ctx.arc(80, 50, 28, 0, Math.PI * 2)
    ctx.fill()
    const blob = await new Promise((r) => c.toBlob(r, "image/png"))
    let captured = null
    const original = HTMLInputElement.prototype.click
    HTMLInputElement.prototype.click = function () {
      if (this.type === "file") {
        captured = this
        return
      }
      return original.call(this)
    }
    document.querySelector('[aria-label="Place image"]').click()
    HTMLInputElement.prototype.click = original
    if (!captured) return JSON.stringify({ error: "no file input captured" })
    const file = new File([blob], "verify-fill.png", { type: "image/png" })
    const data = new DataTransfer()
    data.items.add(file)
    captured.files = data.files
    captured.dispatchEvent(new Event("change", { bubbles: true }))
    await waitFor(() => document.querySelectorAll(".canvas-fill-mode").length > 0)
    await sleep(400)
    return JSON.stringify({
      layers: [...document.querySelectorAll(".canvas-layer-list .canvas-row-main")].map((e) => e.textContent.trim()),
      selected: [...document.querySelectorAll('.canvas-layer-row[data-selected="true"] .canvas-layer-main')].map((e) => e.textContent.trim()),
      typeRows: [...document.querySelectorAll(".canvas-prop-static")].map((e) => e.textContent.trim()),
      modes: [...document.querySelectorAll(".canvas-fill-mode")].map((b) => ({ text: b.textContent.trim(), active: b.getAttribute("data-active") })),
      notice: document.querySelector(".canvas-notice")?.textContent ?? null,
    })
  })()
  ```

  Observable result: `layers` contains `verify-fill`, `selected` is `["verify-fill"]`, `typeRows` includes `TypeRECTANGLE`, and `modes` lists `Fill` with `active: "true"` while `Fit`, `Crop`, and `Tile` have `active: null`. `notice` is `null`.
- **Switch to Fit.** Click the `Fit` mode button and wait for it to become active. Run `tools.browser.evaluate({ tabID, script })`:

  ```js
  (async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const fit = [...document.querySelectorAll(".canvas-fill-mode")].find((b) => b.textContent.trim() === "Fit")
    if (!fit) return JSON.stringify({ error: "no Fit button" })
    fit.click()
    const t = performance.now()
    while (performance.now() - t < 8000) {
      const save = document.querySelector(".canvas-save-label")?.textContent ?? ""
      if (save.startsWith("Saved")) break
      await sleep(150)
    }
    return JSON.stringify({
      modes: [...document.querySelectorAll(".canvas-fill-mode")].map((b) => ({ text: b.textContent.trim(), active: b.getAttribute("data-active") })),
      save: document.querySelector(".canvas-save-label")?.textContent ?? null,
    })
  })()
  ```

  Observable result: `Fit` has `active: "true"`, the other modes have `active: null`, and `save` starts with `Saved`.
- **Reload and confirm persistence.** Fetch a fresh authenticated URL with `bun --cwd packages/app .claude/skills/verify/scripts/verify.ts url`, navigate the tab to it, wait for ready, click the `verify-fill` layer row, and read the active fill mode. Run `tools.browser.navigate({ tabID, url })` followed by `tools.browser.evaluate({ tabID, script })` with an async wait for `.canvas-root[data-phase="ready"]`, then click the `.canvas-layer-list .canvas-row-main` whose text is `verify-fill`. Observable result: `verify-fill` is present after reload, is selected, and the mode buttons still report `Fit` with `data-active="true"`.
- **Capture proof.** While the window is visible, capture the selected layer state and save these artifacts under `packages/app/.claude/skills/verify/artifacts/canvas-image-fills/`:
  - `tools.browser.evaluate` returning the state JSON (`feature`, `entry`, `href`, `title`, `phase`, `layers`, `selected`, `typeRows`, `imageFillModes`, `imageFillSection`, `saveLabel`) saved as `after-reload-fit-active.state.json`.
  - `tools.browser.snapshot({ tabID, depth: 20 })` saved as `after-reload-fit-active.aria.txt`.
  - Screenshot command from the repository root:

    ```powershell
    powershell -NoProfile -ExecutionPolicy Bypass -File packages/app/.claude/skills/verify/scripts/capture-window.ps1 -Path packages/app/.claude/skills/verify/artifacts/canvas-image-fills/after-reload-fit-active.png
    ```

    The PNG shows the OpenCode shell, the `127.0.0.1:4445/canvas` address bar, the `verify-fill` layer, and the rendered gradient image.

## Gotchas

- `Place image` creates a hidden `<input type="file">` on each click and opens the native picker. Patch `HTMLInputElement.prototype.click` synchronously around the button `.click()`, restore it immediately, then assign `files` with `DataTransfer` and dispatch `change`. Do not call the button click without the patch.
- The layer name is the file name without its extension: `verify-fill.png` becomes `verify-fill`. Use that exact name in selectors and assertions.
- `Fill` is active immediately after placement. `.canvas-fill-mode` buttons exist only while the image layer is selected; after a reload, select the layer row before reading them.
- In the narrow Review pane the right design panel can be clipped or hidden by CSS, while its controls remain in the DOM. Use the DOM state JSON for mode proof; the window screenshot shows the rendered image and selected layer.
- Do not paste a long PNG base64 string into the evaluated script; hand-copied base64 failed `atob` decoding. Generate the fixture with `canvas.toBlob()` as shown.
- Wait for `.canvas-save-label` to start with `Saved` before reloading; clicking `Fit` triggers an asynchronous save and the label first reads `Saving…`.
- The app strips `auth_token` from the address bar after load. `location.reload()` returns to **Connect to a server**; always re-navigate to a fresh `verify.ts url` output for the reload proof.
- The first cold Vite load can take tens of seconds and `tools.browser.navigate` may time out with an unknown outcome. Check `tools.browser.tabs.list({})` and wait for `data-phase="ready"` in `evaluate` instead of assuming navigation failed.
- `tools.browser.snapshot` can return only a sparse root tree when the desktop window is minimized or covered. Raise/capture the window with `capture-window.ps1` before taking the ARIA snapshot.
- If `tools.browser.screenshot` fails with `Screenshot needs a visible tab`, use `capture-window.ps1`; this is an environment limitation, not a Canvas failure.
