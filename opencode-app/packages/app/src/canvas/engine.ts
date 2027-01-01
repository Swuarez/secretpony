import init, { CanvasEngine } from "./pkg/figcraft_canvas_engine.js"

/** Status snapshot the engine reports after every command and pointer event. */
export type EngineStatus = {
  document: string
  path: string | null
  dirty: boolean
  page: number
  selection: number[]
  tool: string
  zoom: number
  undo: number
  redo: number
  documents: number
}

export type Bounds = { x: number; y: number; w: number; h: number }

export type LayerNode = {
  id: number
  name: string
  type: string
  parent: number | null
  children: number[]
  visible: boolean
  locked: boolean
  bounds: Bounds | null
}

export type LayerTree = { page: number; name: string; nodes: LayerNode[] }

export type PageSummary = { id: number; name: string; current: boolean; children: number; divider: boolean }

export type Camera = { cx: number; cy: number; zoom: number; vw: number; vh: number }

export type EngineEnvelope<T = unknown> = {
  ok: boolean
  result?: T
  error?: string
  status?: EngineStatus
  layers?: LayerTree | null
}

export type PointerEnvelope = { ok: boolean; status?: EngineStatus; error?: string }

export type ViewEnvelope = { ok: boolean; view?: Camera; error?: string }

export type PagesEnvelope = { ok: boolean; pages?: PageSummary[]; error?: string }

export type RenderEnvelope = { ok: boolean; width?: number; height?: number; bytes?: number; error?: string }

export type SaveResult = { name: string; bytes: number; data: string }

let boot: Promise<WebAssembly.Memory> | undefined

/** Instantiate the wasm module once per window; later calls reuse its memory export. */
export function bootEngine() {
  boot ??= init()
    .then((wasm) => wasm.memory)
    .catch((error: unknown) => {
      boot = undefined
      throw error
    })
  return boot
}

/** A fresh engine session (one open document). Call `free()` when leaving the document. */
export function newEngine() {
  return new CanvasEngine()
}

export type EngineHandle = CanvasEngine

export function errorText(error: unknown) {
  if (error instanceof Error) return error.message
  return String(error)
}
