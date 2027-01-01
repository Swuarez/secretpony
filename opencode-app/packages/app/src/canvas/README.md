# Canvas

Figma-like canvas surface for OpenCode Dev. The editor engine is [FigCraft](https://github.com/storytold/figcraft) `v0.21.0` (`8484515ecdaaeb1da86e4a452cad52b4d9bd5857`) compiled to WebAssembly behind a thin wasm-bindgen facade (`engine-src/`), rendered into a 2D canvas with the host page showing through. The UI shell (pages, layers, design/prototype/inspect, toolbars) is SolidJS on OpenCode's theme tokens.

## Layout

- `route.tsx` — `CanvasScreen` route entry (`/canvas`).
- `canvas.tsx` — view shell: left panel, canvas viewport, overlays, right panel.
- `controller.ts` — store, engine boot, document list/open/new/import/export, autosave, pointer/wheel/keyboard wiring, render scheduling.
- `panels.tsx` — Documents / Pages / Layers, Design / Prototype / Inspect.
- `toolbar.tsx` — top floating toolbar and bottom zoom/save bar.
- `engine.ts` — wasm-bindgen loader and envelope types.
- `storage.ts` — IndexedDB document store (`.figcraft` bytes), last-opened doc, download helpers.
- `machine.ts` — boot phase state machine (`booting | ready | failed`).
- `pkg/` — generated wasm-bindgen output (`figcraft_canvas_engine.js`, `.d.ts`, `_bg.wasm`).
- `figcraft-canvas-engine/` (under `opencode-app/`) — facade crate source, overlay onto the FigCraft checkout.
- `third-party/figcraft/` — FigCraft notices and licenses (MIT OR Apache-2.0).

## Rebuild the engine

```powershell
# 1. Clone FigCraft at the pinned revision and drop the facade crate in
git clone https://github.com/storytold/figcraft C:\tmp\figcraft
git -C C:\tmp\figcraft checkout 8484515ecdaaeb1da86e4a452cad52b4d9bd5857
Copy-Item -Recurse <repo>\opencode-app\figcraft-canvas-engine C:\tmp\figcraft\apps\figcraft-canvas-engine
rustup target add wasm32-unknown-unknown

# 2. Build and bind
Set-Location C:\tmp\figcraft
cargo build -p figcraft-canvas-engine --target wasm32-unknown-unknown --release
wasm-bindgen --target web --out-dir <repo>\packages\app\src\canvas\pkg --out-name figcraft_canvas_engine `
  target\wasm32-unknown-unknown\release\figcraft_canvas_engine.wasm
```

For a smaller asset build with the workspace's `web-release` profile (`--profile web-release`), then run `wasm-bindgen` against `target\wasm32-unknown-unknown\web-release\figcraft_canvas_engine.wasm`; optionally pass the output through `wasm-opt -Oz`.

## Engine notes

- `render(..., bg = 0)` renders a transparent backdrop so the OpenCode viewport color shows behind the page; any other `bg` is packed `0xRRGGBBAA`.
- `frame_ptr()` / `frame_len()` point into wasm linear memory; read them immediately before the next wasm call and wrap in an `ImageData` with no copy.
- Text needs fonts in the engine's database: the controller loads `/assets/Inter.ttf` with `load_font` once per boot.
- Pointer coordinates are page coordinates; the controller mirrors the camera (`origin = center - viewport / (2 * zoom)`) and uses `light_command("view.set", …)` for wheel zoom/pan and viewport sync.
- Image fills use the engine's `image.place` (selected layer as `target`, or a new image layer scaled to the viewport center) and `fill.set` with the returned image paint for Fill / Fit / Crop / Tile mode.
- Components use `component.create` from the selection, `component.list` for the Assets list, `instance.create` to place, and `component.detach` to unlink.

## Headless engine

`packages/plugin-canvas/src/headless.ts` loads the same `pkg/` wasm in Bun on the server (resolved as `../../app/src/canvas/pkg` from the plugin package). Each session gets one engine instance; the document is saved to plugin storage under `canvas.headless.<sessionID>` and reloaded on demand. When no browser window is attached to a session, `CanvasConnection.request` runs actions against this headless engine instead of failing with `[canvas.disconnected]`.
