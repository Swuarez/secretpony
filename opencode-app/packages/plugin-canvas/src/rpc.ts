export * as Canvas from "./rpc.js"

import { Schema } from "effect"
import { Rpc } from "@opencode/schema/rpc"
import { Session } from "@opencode/schema/session"
import { optional } from "@opencode/schema/schema"
import type { Tool } from "@opencode/schema/tool"

/** Engine commands the AI may run. Everything here is a real engine command; the list is the whole surface. */
export const ENGINE_COMMANDS = [
  "node.create",
  "node.set",
  "node.get",
  "node.find",
  "node.reparent",
  "node.reorder",
  "text.set",
  "edit.delete",
  "edit.duplicate",
  "edit.undo",
  "edit.redo",
  "select.set",
  "select.none",
  "page.add",
  "page.select",
  "page.rename",
  "page.list",
  "object.rename",
  "object.toggleVisible",
  "object.toggleLock",
  "fill.add",
  "fill.set",
  "fill.remove",
  "stroke.add",
  "stroke.set",
  "stroke.remove",
  "view.zoomFit",
  "view.zoomSelection",
  "view.zoomIn",
  "view.zoomOut",
  "layout.stack",
  "image.place",
  "image.replace",
  "image.adjust",
  "image.cropRatio",
  "image.resizeToFit",
  "component.create",
  "component.createSet",
  "component.list",
  "component.detach",
  "instance.create",
  "instance.swap",
] as const

export const EngineCommand = Schema.Literals(ENGINE_COMMANDS).annotate({
  identifier: "Canvas.EngineCommand",
})
export type EngineCommand = typeof EngineCommand.Type
export type Json = Schema.Schema.Type<typeof Schema.Json>

const short = Schema.String.check(Schema.isMaxLength(2_048))
const text = Schema.String.check(Schema.isMaxLength(20_000))
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const finite = Schema.Finite
const ids = Schema.Array(finite).check(Schema.isMaxLength(10_000))
const jsonObject = Schema.Record(Schema.String, Schema.Json)

export const EngineStatus = Schema.Struct({
  document: Schema.String,
  path: Schema.NullOr(Schema.String),
  dirty: Schema.Boolean,
  page: finite,
  selection: ids,
  tool: Schema.String,
  zoom: finite,
  undo: finite,
  redo: finite,
  documents: finite,
}).annotate({ identifier: "Canvas.EngineStatus" })

export const Camera = Schema.Struct({
  cx: finite,
  cy: finite,
  zoom: finite,
  vw: finite,
  vh: finite,
}).annotate({ identifier: "Canvas.Camera" })

export const PageSummary = Schema.Struct({
  id: finite,
  name: Schema.String,
  current: Schema.Boolean,
  children: count,
  divider: Schema.Boolean,
}).annotate({ identifier: "Canvas.PageSummary" })

export const Snapshot = Schema.Struct({
  status: EngineStatus,
  pages: Schema.Array(PageSummary),
  layerCount: count,
  view: Camera,
  documentId: Schema.NullOr(Schema.String),
}).annotate({ identifier: "Canvas.Snapshot" })
export type Snapshot = typeof Snapshot.Type

export const Bounds = Schema.Struct({ x: finite, y: finite, w: finite, h: finite }).annotate({
  identifier: "Canvas.Bounds",
})

export const LayerNode = Schema.Struct({
  id: finite,
  name: Schema.String,
  type: Schema.String,
  parent: Schema.NullOr(finite),
  children: ids,
  visible: Schema.Boolean,
  locked: Schema.Boolean,
  bounds: Schema.NullOr(Bounds),
}).annotate({ identifier: "Canvas.LayerNode" })

export const LayerTree = Schema.Struct({
  page: finite,
  name: Schema.String,
  nodes: Schema.Array(LayerNode),
}).annotate({ identifier: "Canvas.LayerTree" })
export type LayerTree = typeof LayerTree.Type

export const Action = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot") }),
  Schema.Struct({ type: Schema.Literal("layers") }),
  Schema.Struct({ type: Schema.Literal("exec"), command: EngineCommand, params: optional(Schema.Json) }),
]).annotate({ identifier: "Canvas.Action" })
export type Action = typeof Action.Type

const attachment = { sessionID: Session.ID, connectionID: Schema.String }
const request = { ...attachment, requestID: Schema.String }
const errors = { unavailable: Schema.Struct({}) }

export const Control = Schema.Union([
  Schema.Struct({ type: Schema.Literal("attached"), connectionID: Schema.String, version: Schema.Literal(1) }),
  Schema.Struct({
    type: Schema.Literal("command"),
    connectionID: Schema.String,
    requestID: Schema.String,
    action: Action,
  }),
  Schema.Struct({ type: Schema.Literal("cancel"), connectionID: Schema.String, requestID: Schema.String }),
])
  .pipe(Schema.toTaggedUnion("type"))
  .annotate({ identifier: "Canvas.Control" })
export type Control = typeof Control.Type

export const Definition = Rpc.define({
  id: "experimental.canvas",
  methods: {
    attach: {
      input: Schema.Struct({ ...attachment, version: Schema.Literal(1) }),
      output: Schema.Literals(["closed", "replaced"]),
      errors,
    },
    detach: { input: Schema.Struct(attachment), output: Schema.Void, errors },
    result: {
      input: Schema.Struct({
        ...request,
        ok: Schema.Boolean,
        result: optional(Schema.Json),
        error: optional(short),
      }),
      output: Schema.Void,
      errors,
    },
  },
  events: { control: { schema: Control } },
})

const noInput = Schema.Struct({})

const getInput = Schema.Struct({
  id: finite.annotate({ description: "Layer ID from canvas.layers, canvas.find or canvas.create." }),
  depth: optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 64 }))).annotate({
    description: "Child depth to include, 0–64. Default 1. 0 returns the layer alone with its child count.",
  }),
  fields: optional(Schema.Array(short).check(Schema.isMaxLength(256))).annotate({
    description: "Property names to include on the returned layer.",
  }),
  outline: optional(Schema.Boolean).annotate({ description: "Return a compact outline instead of full properties." }),
})

const findInput = Schema.Struct({
  root: optional(finite).annotate({ description: "Layer ID whose subtree to search. Omit for the current page." }),
  name: optional(short).annotate({ description: "Literal name substring." }),
  type: optional(short).annotate({ description: "Layer type, for example RECTANGLE, FRAME or TEXT." }),
  text: optional(short).annotate({ description: "Characters substring on text layers." }),
  component: optional(Schema.Boolean).annotate({ description: "Only instances of components." }),
  orphaned: optional(Schema.Boolean).annotate({ description: "Only layers whose parent no longer exists." }),
  limit: optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }))).annotate({
    description: "Maximum matches, 1–10000. Default 100.",
  }),
})

const createInput = Schema.Struct({
  type: Schema.String.annotate({
    description:
      "Layer type: rectangle, ellipse, polygon, star, line, arrow, vector, path, text, frame, component, group, section, slice.",
  }),
  parent: optional(finite).annotate({ description: "Parent layer ID. Omit to place on the current page." }),
  x: optional(finite),
  y: optional(finite),
  width: optional(finite),
  height: optional(finite),
  name: optional(short),
  text: optional(text),
  characters: optional(text),
  props: optional(jsonObject).annotate({
    description:
      "Extra node properties: fills, strokes, cornerRadius, opacity and other node.set keys. Prefer plain CSS strings: fills: [\"#ff0000\"]. Paint objects use lowercase camelCase type, for example { type: \"solid\", color: \"#ff0000\" } or { type: \"linearGradient\", stops: [\"#fff\", \"#000\"] }.",
  }),
  children: optional(Schema.Array(Schema.Json).check(Schema.isMaxLength(1_000))).annotate({
    description: "Inline child nodes, each with the same shape as this input.",
  }),
})

const updateInput = Schema.Struct({
  id: optional(finite).annotate({ description: "Layer ID to update." }),
  ids: optional(ids).annotate({ description: "Several layer IDs to update with the same properties." }),
  props: optional(jsonObject).annotate({
    description:
      "Properties to set (flat, or nested under props): name, visible, locked, opacity, x, y, width, height, rotation, fills, strokes, strokeWeight, cornerRadius, characters, fontSize, fontFamily, fontWeight, lineHeight, letterSpacing, textAlign, layout, gap, padding, effects. Prefer plain CSS strings: fills: [\"#ff0000\"]. Paint objects use lowercase camelCase type, for example { type: \"solid\", color: \"#ff0000\" }.",
  }),
  name: optional(short),
  visible: optional(Schema.Boolean),
  locked: optional(Schema.Boolean),
  opacity: optional(finite),
  x: optional(finite),
  y: optional(finite),
  width: optional(finite),
  height: optional(finite),
  rotation: optional(finite),
  cornerRadius: optional(finite),
  fills: optional(Schema.Array(Schema.Json)),
  strokes: optional(Schema.Array(Schema.Json)),
})

const textInput = Schema.Struct({
  id: optional(finite).annotate({ description: "Text layer ID. Defaults to the selected layer." }),
  characters: text.annotate({ description: "Full replacement text for the layer." }),
})

const deleteInput = Schema.Struct({
  ids: optional(ids).annotate({ description: "Layer IDs to delete. Defaults to the current selection." }),
  closeGaps: optional(Schema.Boolean).annotate({ description: "Close the space left in auto-layout parents." }),
})

const duplicateInput = Schema.Struct({
  ids: optional(ids).annotate({ description: "Layer IDs to duplicate. Defaults to the current selection." }),
  dx: optional(finite).annotate({ description: "Horizontal offset for the copies." }),
  dy: optional(finite).annotate({ description: "Vertical offset for the copies." }),
})

const selectInput = Schema.Struct({
  ids: ids.annotate({ description: "Layer IDs to select. Pass an empty array to clear the selection." }),
})

const execInput = Schema.Struct({
  command: EngineCommand.annotate({ description: "Engine command from the whitelist." }),
  params: optional(Schema.Json).annotate({ description: "Command parameters, as documented on the matching tool." }),
})

export const Operations: readonly Operation[] = [
  {
    name: "status",
    description: "Read the open Canvas document: name, dirty state, current page, zoom, selection and layer count.",
    input: noInput,
    output: Snapshot,
    build: () => ({ type: "snapshot" }),
  },
  {
    name: "layers",
    description: "List the current page's layer tree with IDs, types, parents, children, visibility, lock and bounds.",
    input: noInput,
    output: LayerTree,
    build: () => ({ type: "layers" }),
  },
  {
    name: "get",
    description: "Read one layer's properties and optionally its descendants by ID.",
    input: getInput,
    output: Schema.Json,
    build: (input) => ({ type: "exec", command: "node.get", params: input as Json }),
  },
  {
    name: "find",
    description: "Find layers on the current page by name, type, text, component or orphan status.",
    input: findInput,
    output: Schema.Json,
    build: (input) => ({ type: "exec", command: "node.find", params: input as Json }),
  },
  {
    name: "create",
    description:
      "Create a layer (rectangle, ellipse, text, frame and so on) on the current page or inside a parent. Returns { id, children? }. Optionally place nested children.",
    input: createInput,
    output: Schema.Json,
    build: (input) => ({ type: "exec", command: "node.create", params: input as Json }),
  },
  {
    name: "update",
    description: "Set properties on one layer or several layers: name, position, size, opacity, corner radius, fills, strokes and more.",
    input: updateInput,
    output: Schema.Json,
    build: (input) => ({ type: "exec", command: "node.set", params: input as Json }),
  },
  {
    name: "text",
    description: "Replace the characters of a text layer.",
    input: textInput,
    output: Schema.Json,
    build: (input) => ({ type: "exec", command: "text.set", params: input as Json }),
  },
  {
    name: "delete",
    description: "Delete layers by ID, or the current selection when IDs are omitted.",
    input: deleteInput,
    output: Schema.Json,
    build: (input) => ({ type: "exec", command: "edit.delete", params: input as Json }),
  },
  {
    name: "duplicate",
    description: "Duplicate layers by ID, or the current selection, with an optional offset.",
    input: duplicateInput,
    output: Schema.Json,
    build: (input) => ({ type: "exec", command: "edit.duplicate", params: input as Json }),
  },
  {
    name: "select",
    description: "Select layers by ID in the canvas editor. Pass an empty array to clear the selection.",
    input: selectInput,
    output: Schema.Json,
    build: (input) => ({ type: "exec", command: "select.set", params: input as Json }),
  },
  {
    name: "exec",
    description:
      "Run any allowed engine command directly with its parameters, for operations without a dedicated tool such as reparent, reorder, pages, fills, strokes, undo, redo and zoom.",
    input: execInput,
    output: Schema.Json,
    build: (input) => {
      const value = input as { command: EngineCommand; params?: Json }
      return { type: "exec", command: value.command, params: value.params }
    },
  },
]

export type Operation = {
  readonly name: string
  readonly description: string
  readonly input: Tool.ValueSchema
  readonly output: Schema.Codec<unknown>
  readonly build: (input: unknown) => Action
}
