export * as CanvasHeadless from "./headless.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import type { Session } from "@opencode/schema/session"
import { Tool } from "@opencode/schema/tool"
import { Effect, Semaphore } from "effect"
import { Canvas } from "./rpc.js"

/** Storage key per session; the value is the saved `.figcraft` file as base64 plus its display name. */
const PREFIX = "canvas.headless."

/** Same generated wasm-bindgen package the app loads, resolved from this package to the app package. */
const ENGINE_JS = new URL("../../app/src/canvas/pkg/figcraft_canvas_engine.js", import.meta.url)
const ENGINE_WASM = new URL("../../app/src/canvas/pkg/figcraft_canvas_engine_bg.wasm", import.meta.url)

type Engine = {
  open(name: string, bytes: Uint8Array): string
  command(id: string, paramsJson: string): string
  status(): string
  pages(): string
  view(): string
  save(): string
  mark_saved(): string
  free(): void
}

type EngineModule = {
  default: (input: { module_or_path: ArrayBuffer }) => Promise<unknown>
  CanvasEngine: new () => Engine
}

type EngineStatus = {
  document: string
  dirty: boolean
}

type LayerTree = {
  page: number
  name: string
  nodes: unknown[]
}

type Envelope = {
  ok: boolean
  result?: unknown
  error?: string
  status?: EngineStatus
  layers?: LayerTree | null
}

type HeadlessDocument = {
  engine: Engine
  name: string
}

type StoredDocument = {
  name: string
  data: string
}

let modulePromise: Promise<EngineModule> | undefined

function loadModule() {
  modulePromise ??= (async () => {
    const module = (await import(ENGINE_JS.href)) as EngineModule
    const wasm = await Bun.file(ENGINE_WASM).arrayBuffer()
    await module.default({ module_or_path: wasm })
    return module
  })().catch((error: unknown) => {
    modulePromise = undefined
    throw error
  })
  return modulePromise
}

function parse<T>(raw: string) {
  return JSON.parse(raw) as T
}

function engineError(message: string) {
  return new Tool.Error({ message: `[canvas.error] ${message}` })
}

function isStoredDocument(value: unknown): value is StoredDocument {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return typeof record.name === "string" && typeof record.data === "string"
}

/**
 * Server-side canvas engine: runs the same FigCraft wasm in Bun and keeps one document per session in
 * storage, so canvas tools still work when no browser window is attached to the session.
 */
export const make = Effect.fn("CanvasHeadless.make")(function* (ctx: Pick<Context, "storage">) {
  const documents = new Map<Session.ID, HeadlessDocument>()
  const locks = new Map<Session.ID, Semaphore.Semaphore>()

  const lockFor = (sessionID: Session.ID) => {
    let lock = locks.get(sessionID)
    if (!lock) {
      lock = Semaphore.makeUnsafe(1)
      locks.set(sessionID, lock)
    }
    return lock
  }

  const persist = (sessionID: Session.ID, document: HeadlessDocument) =>
    Effect.gen(function* () {
      const env = parse<Envelope>(document.engine.save())
      const saved = env.result as { name?: string; data?: string } | undefined
      if (!env.ok || !saved?.data) return yield* Effect.fail(engineError(env.error ?? "save failed"))
      const name = saved.name ?? document.name
      yield* ctx.storage.set(PREFIX + sessionID, { name, data: saved.data } satisfies StoredDocument)
      document.name = name
      document.engine.mark_saved()
    })

  const openDocument = (sessionID: Session.ID) =>
    Effect.gen(function* () {
      const cached = documents.get(sessionID)
      if (cached) return cached
      const module = yield* Effect.tryPromise({
        try: () => loadModule(),
        catch: (error) =>
          engineError(`Canvas engine unavailable: ${error instanceof Error ? error.message : String(error)}`),
      })
      const engine = new module.CanvasEngine()
      const stored = yield* ctx.storage.get(PREFIX + sessionID)
      if (isStoredDocument(stored)) {
        const env = parse<Envelope>(engine.open(stored.name, new Uint8Array(Buffer.from(stored.data, "base64"))))
        if (!env.ok) {
          engine.free()
          return yield* Effect.fail(engineError(env.error ?? "could not open the saved Canvas document"))
        }
        const document: HeadlessDocument = { engine, name: stored.name }
        documents.set(sessionID, document)
        return document
      }
      const created = parse<Envelope>(engine.command("file.new", "{}"))
      if (!created.ok || !created.status) {
        engine.free()
        return yield* Effect.fail(engineError(created.error ?? "could not create the Canvas document"))
      }
      const document: HeadlessDocument = { engine, name: created.status.document || "Untitled" }
      documents.set(sessionID, document)
      yield* persist(sessionID, document)
      return document
    })

  const perform = (sessionID: Session.ID, action: Canvas.Action): Effect.Effect<Canvas.Json, Tool.Error> =>
    Effect.gen(function* () {
      const document = yield* openDocument(sessionID)
      if (action.type === "snapshot") {
        const current = parse<Envelope>(document.engine.status())
        if (!current.ok || !current.status || !current.layers) {
          return yield* Effect.fail(engineError(current.error ?? "status unavailable"))
        }
        const pages = parse<{ ok: boolean; pages?: unknown[]; error?: string }>(document.engine.pages())
        if (!pages.ok) return yield* Effect.fail(engineError(pages.error ?? "pages unavailable"))
        const view = parse<{ ok: boolean; view?: unknown; error?: string }>(document.engine.view())
        if (!view.ok || !view.view) return yield* Effect.fail(engineError(view.error ?? "camera unavailable"))
        return {
          status: current.status,
          pages: pages.pages ?? [],
          layerCount: current.layers.nodes.length,
          view: view.view,
          documentId: `headless:${sessionID}`,
        } as unknown as Canvas.Json
      }
      if (action.type === "layers") {
        const current = parse<Envelope>(document.engine.status())
        if (!current.ok || !current.layers) {
          return yield* Effect.fail(engineError(current.error ?? "layers unavailable"))
        }
        return current.layers as Canvas.Json
      }
      const params = action.params === undefined ? "{}" : JSON.stringify(action.params)
      const env = parse<Envelope>(document.engine.command(action.command, params))
      if (!env.ok) return yield* Effect.fail(engineError(env.error ?? `${action.command} failed`))
      if (env.status?.dirty) yield* persist(sessionID, document)
      return (env.result ?? null) as Canvas.Json
    })

  const execute = (sessionID: Session.ID, action: Canvas.Action) =>
    lockFor(sessionID).withPermit(perform(sessionID, action))

  const release = (sessionID: Session.ID, forget: boolean) =>
    Effect.suspend(() => {
      const document = documents.get(sessionID)
      documents.delete(sessionID)
      locks.delete(sessionID)
      document?.engine.free()
      if (!forget) return Effect.void
      return ctx.storage.remove(PREFIX + sessionID).pipe(Effect.catchCause(() => Effect.void))
    })

  const disposeAll = Effect.sync(() => {
    for (const document of documents.values()) document.engine.free()
    documents.clear()
    locks.clear()
  })

  return { execute, release, disposeAll }
})
