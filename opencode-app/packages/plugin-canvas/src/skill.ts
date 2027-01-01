export * as CanvasSkill from "./skill.js"

import { AbsolutePath } from "@opencode/schema/schema"
import { Skill } from "@opencode/schema/skill"

export const id = Skill.ID.make("canvas")

/** How to use the canvas tools well. Listed only while a session may drive the canvas. */
export const info = Skill.Info.make({
  id,
  name: Skill.Name.make("Canvas"),
  description:
    "Use the Canvas design editor: read layers, create and edit shapes and frames, set text, fills and strokes, manage pages, and run engine commands. Load it before your first canvas tool call.",
  path: AbsolutePath.make("skill://canvas/SKILL.md"),
  content: [
    "# Canvas editor",
    "",
    "The canvas tools drive the user's open Canvas tab in the OpenCode desktop or web app. The document is the same one the user sees: every change lands live and is saved locally.",
    "",
    "## Basics",
    "",
    "- For every canvas task, call the tools via execute (`tools.canvas.*`). Make changes on the canvas by calling the tools; do not print tool code as your answer. Reply briefly only after the tool calls finish.",
    "- Call `tools.canvas.status({})` first to learn the document, current page, zoom, selection and layer count.",
    "- `tools.canvas.layers({})` returns the current page's layer tree: IDs, types, parents, children, visibility, lock and bounds.",
    "- `tools.canvas.get`, `find`, `create`, `update`, `text`, `delete`, `duplicate` and `select` cover the common edits. `tools.canvas.exec` runs any allowed engine command directly, including `node.reparent`, `node.reorder`, `page.add`, `page.select`, `fill.add`, `stroke.set`, `edit.undo`, `edit.redo`, zoom and `layout.stack` (arrange `ids` in a row/column with `direction` and `gap`). `tools.canvas.export` returns a design-to-code spec (status, pages, layer tree with bounds); use it, then call `canvas.get` per layer for fills and text before writing code.",
    "- `tools.canvas.create` returns `{ id, children? }` for the new layer; read `id` from the result instead of guessing one. Other edit tools return the engine's command result, and `tools.canvas.layers` or `tools.canvas.get` show the current state.",
    "- Image fills: `image.place` takes `{ data (base64 image bytes), mode (fill|fit|crop|tile), target? (layer id to fill; omit to place a new image layer), x?, y?, width?, height?, name? }` and returns `{ id, image, width, height }`. `image.replace` swaps the image in an existing fill, `image.adjust` applies presets (`vivid`, `muted`, `warm`, `cool`, `blackAndWhite`, `fade`) or `filters`, and `image.cropRatio` / `image.resizeToFit` reshape the box.",
    "- Components: `component.create` with `{ ids }` turns a layer or selection into a main component; `component.list` returns `[{ id, name, type, page, instances }]`; `instance.create` with `{ component, x?, y? }` places an instance; `component.detach` with `{ ids }` turns an instance back into plain layers; `component.createSet` builds variants. Edit the main component to update every instance.",
    "- Without an attached browser window the engine runs headless on the server and persists the session's document there; `canvas.status`, `canvas.layers` and `canvas.exec` still work.",
    "- Coordinates are in document pixels with the page origin at `0,0`; `width` and `height` are positive bounds.",
    "- Colors in `fills` and `strokes` accept CSS color strings such as `\"#ff0000\"` or `\"rgb(255, 0, 0)\"`, `{ r, g, b, a }` objects with 0-1 channels, or paint objects. A paint's `type` is lowercase camelCase: a solid paint is `{ type: \"solid\", color: \"#ff0000\" }`, a gradient is `{ type: \"linearGradient\", stops: [\"#ffffff\", \"#000000\"] }`. Passing `\"none\"` or `null` to `fill` or `stroke` removes it. Figma-style uppercase `SOLID` is rejected.",
    "",
    "## Recipes",
    "",
    "### Draw a card",
    "",
    "```js",
    "const frame = await tools.canvas.create({ type: \"frame\", x: 0, y: 0, width: 360, height: 220, name: \"Card\", props: { fills: [\"#ffffff\"], cornerRadius: 16 } })",
    "const title = await tools.canvas.create({ type: \"text\", parent: frame.id, x: 24, y: 24, text: \"Hello\" })",
    "await tools.canvas.update({ id: title.id, props: { fontSize: 24, fills: [\"#111111\"] } })",
    "return await tools.canvas.layers({})",
    "```",
    "",
    "### Draw a red rectangle",
    "",
    "```js",
    "const box = await tools.canvas.create({ type: \"rectangle\", name: \"Box\", x: 100, y: 100, width: 240, height: 140, props: { fills: [\"#ff0000\"] } })",
    "return box.id",
    "```",
    "",
    "### Adjust existing layers",
    "",
    "Use `tools.canvas.find` to locate layers by name, type or text, then `tools.canvas.update` with a layer ID and the property map, or `tools.canvas.text` to replace text. `tools.canvas.select` highlights the result for the user.",
    "",
    "## When something fails",
    "",
    "- `[canvas.disconnected]`: no session is attached to the canvas. Ask the user to enable Canvas for this project in the composer or attach it from the Canvas AI panel; repeating the call will not help.",
    "- `[canvas.timeout]`: the desktop did not answer in time and the action may have run. Call `canvas.status` or `canvas.layers` before repeating a change.",
    "- Refresh stale IDs with `canvas.layers` or `canvas.find` instead of guessing one.",
    "- Only call engine commands from the whitelist. Unknown commands are rejected without changing the document.",
  ].join("\n"),
})
