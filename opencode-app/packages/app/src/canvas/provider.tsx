import { createContext, createEffect, createMemo, createSignal, on, onCleanup, untrack, useContext, type Accessor, type ParentProps } from "solid-js"
import { reconcile } from "solid-js/store"
import { Schema } from "effect"
import type { Canvas } from "@opencode/plugin-canvas/rpc"
import { getFilename } from "@opencode/util/path"
import { uuid } from "@opencode/util/uuid"
import { useLayout } from "@/shell/state/layout"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { Persistence } from "@/runtime/persistence/schema"
import { ServerConnection } from "@/runtime/server/registry"
import { useGlobal, type ServerCtx } from "@/runtime/server/runtime"
import { errorText } from "./engine"
import { createCanvasController, type CanvasController } from "./controller"
import { pinCanvasSession } from "./retention"

const CANVAS_RPC_ID = "experimental.canvas"
const CANVAS_CONTROL_EVENT = `rpc.${CANVAS_RPC_ID}.control`
async function rpcCall<T>(ctx: ServerCtx, directory: string, method: string, input: unknown): Promise<T> {
  const response = await ctx.sdk.api.rpc.call({
    rpcID: CANVAS_RPC_ID,
    method,
    location: { directory },
    input: input as never,
  })
  return response.output as T
}

function subscribeControl(ctx: ServerCtx, handler: (data: Canvas.Control) => void) {
  const abort = new AbortController()
  void (async () => {
    try {
      for await (const event of ctx.sdk.api.event.subscribe({
        types: [CANVAS_CONTROL_EVENT],
        signal: abort.signal,
      })) {
        if (event.type !== CANVAS_CONTROL_EVENT) continue
        handler(event.data as Canvas.Control)
      }
    } catch (error) {
      if (!abort.signal.aborted) console.warn("[canvas] control subscription closed", error)
    }
  })()
  return () => abort.abort()
}

export type CanvasTargetPhase = "attaching" | "attached" | "error"

export type CanvasTarget = {
  readonly serverKey: ServerConnection.Key
  readonly directory: string
  readonly sessionID: string
  readonly connectionID: string
  readonly phase: CanvasTargetPhase
  readonly error?: string
}

export type CanvasProject = {
  readonly key: string
  readonly serverKey: ServerConnection.Key
  readonly directory: string
  readonly name: string
  readonly server: string
}

export type CanvasMessageItem = {
  readonly id: string
  readonly role: "user" | "assistant"
  readonly kind: "text" | "tool"
  readonly text?: string
  readonly tool?: string
  readonly detail?: string
  readonly status?: string
}

type CanvasContextValue = {
  readonly controller: CanvasController
  readonly projects: Accessor<CanvasProject[]>
  readonly project: Accessor<CanvasProject | undefined>
  readonly target: Accessor<CanvasTarget | undefined>
  readonly messages: Accessor<CanvasMessageItem[]>
  readonly enabled: (serverKey: ServerConnection.Key, directory: string) => boolean
  readonly setProjectEnabled: (serverKey: ServerConnection.Key, directory: string, value: boolean) => void
  readonly selectProject: (key: string) => void
  readonly activateSession: (input: {
    serverKey: ServerConnection.Key
    directory: string
    sessionID: string
  }) => Promise<boolean>
  readonly deactivateSession: (sessionID?: string) => void
  readonly sendPrompt: (input: { serverKey: ServerConnection.Key; directory: string; text: string }) => Promise<void>
}

const CanvasContext = createContext<CanvasContextValue>()

export function useCanvas() {
  const value = useContext(CanvasContext)
  if (!value) throw new Error("useCanvas must be used inside CanvasProvider")
  return value
}

export function useCanvasOptional() {
  return useContext(CanvasContext)
}

type ActiveAttachment = {
  readonly attempt: number
  readonly serverKey: ServerConnection.Key
  readonly directory: string
  readonly sessionID: string
  readonly connectionID: string
  off: () => void
  detach: () => void
  settle: (ok: boolean) => void
  ready: Promise<boolean>
  timer?: ReturnType<typeof setTimeout>
}

function projectKey(serverKey: string, directory: string) {
  return `${serverKey}\0${directory}`
}

function errorCode(error: unknown) {
  if (error && typeof error === "object" && "type" in error && typeof error.type === "string") {
    if (error.type === "unavailable") return "unavailable"
    return error.type
  }
  return "failed"
}

function jsonValue(value: unknown): Canvas.Json {
  if (value === undefined) return null
  return JSON.parse(JSON.stringify(value)) as Canvas.Json
}

export function CanvasProvider(props: ParentProps) {
  const global = useGlobal()
  const layout = useLayout()
  const controller = createCanvasController()

  const [enabledStore, setEnabledStore, _, enabledReady] = persisted(
    Persist.global("canvas.ai"),
    Persistence.record(Schema.Boolean),
    {},
  )

  let active: ActiveAttachment | undefined
  let attemptCounter = 0
  const [target, setTarget] = createSignal<CanvasTarget | undefined>(undefined)
  const [selectedKey, setSelectedKey] = createSignal<string | undefined>(undefined)

  function normalizeDirectory(serverKey: ServerConnection.Key, directory: string) {
    const ctx = global.serverCtx(serverKey)
    return ctx?.projects.forDirectory(directory)?.worktree ?? directory
  }

  function updateTarget(attempt: number, patch: Partial<CanvasTarget>) {
    if (active?.attempt !== attempt) return
    setTarget((current) => (current && current.connectionID === active?.connectionID ? { ...current, ...patch } : current))
  }

  function stopActive(detach: boolean) {
    const current = active
    active = undefined
    if (!current) return
    if (current.timer) clearTimeout(current.timer)
    current.off()
    current.settle(false)
    if (detach) current.detach()
  }

  function enabled(serverKey: ServerConnection.Key, directory: string) {
    if (!enabledReady()) return false
    const normalized = normalizeDirectory(serverKey, directory)
    return !!enabledStore[projectKey(serverKey, normalized)]
  }

  function setEnabledFlag(serverKey: ServerConnection.Key, directory: string, value: boolean) {
    const normalized = normalizeDirectory(serverKey, directory)
    setEnabledStore(reconcile({ ...enabledStore, [projectKey(serverKey, normalized)]: value }))
  }

  function setProjectEnabled(serverKey: ServerConnection.Key, directory: string, value: boolean) {
    const normalized = normalizeDirectory(serverKey, directory)
    setEnabledFlag(serverKey, normalized, value)
    if (!value && active?.serverKey === serverKey && active.directory === normalized) {
      stopActive(true)
      setTarget(undefined)
    }
  }

  const projects = createMemo<CanvasProject[]>(() => {
    const list = global.servers.list()
    const result: CanvasProject[] = []
    for (const conn of list) {
      const serverKey = ServerConnection.key(conn)
      const ctx = global.serverCtx(serverKey)
      if (!ctx) continue
      const server = conn.displayName || serverKey
      for (const project of ctx.projects.unique()) {
        const directory = project.worktree
        const name = project.name || getFilename(directory) || directory
        result.push({ key: projectKey(serverKey, directory), serverKey, directory, name, server })
      }
    }
    return result
  })

  const defaultKey = createMemo(() => {
    const selection = layout.home.selection()
    const all = projects()
    if (selection.directory) {
      const serverKey = (selection.server as ServerConnection.Key | undefined) ?? all[0]?.serverKey
      if (serverKey) {
        const selectedDirectory = normalizeDirectory(serverKey, selection.directory)
        const match = all.find(
          (project) =>
            (!selection.server || project.serverKey === selection.server) &&
            project.directory.toLowerCase() === selectedDirectory.toLowerCase(),
        )
        if (match) return match.key
      }
    }
    return all.find((project) => project.serverKey === selection.server)?.key ?? all[0]?.key
  })

  const project = createMemo<CanvasProject | undefined>(() => {
    const chosen = selectedKey()
    const all = projects()
    return all.find((item) => item.key === chosen) ?? all.find((item) => item.key === defaultKey()) ?? all[0]
  })

  function selectProject(key: string) {
    setSelectedKey(key)
  }

  function focusProject(serverKey: ServerConnection.Key, directory: string) {
    const key = projectKey(serverKey, directory)
    if (projects().some((item) => item.key === key)) setSelectedKey(key)
  }

  async function handleCommand(
    entry: ActiveAttachment,
    ctx: ServerCtx,
    requestID: string,
    action: Canvas.Action,
  ) {
    let response: Awaited<ReturnType<CanvasController["executeAction"]>>
    try {
      response = await controller.executeAction(action)
    } catch (error) {
      response = { ok: false, error: errorText(error) }
    }
    try {
      await rpcCall(ctx, entry.directory, "result", {
        sessionID: entry.sessionID,
        connectionID: entry.connectionID,
        requestID,
        ok: response.ok,
        ...(response.ok
          ? { result: jsonValue(response.result) }
          : { error: response.error.slice(0, 2048) }),
      })
    } catch (error) {
      console.warn("[canvas] result report failed", error)
    }
  }

  async function activateSession(input: {
    serverKey: ServerConnection.Key
    directory: string
    sessionID: string
  }): Promise<boolean> {
    const directory = normalizeDirectory(input.serverKey, input.directory)
    focusProject(input.serverKey, directory)

    if (active && active.serverKey === input.serverKey && active.sessionID === input.sessionID) {
      const current = untrack(target)
      if (current?.phase === "attached") return true
      if (current?.phase === "attaching") return active.ready
    }

    const ctx = global.serverCtx(input.serverKey)
    if (!ctx) return false
    await controller.ensureStarted()
    if (controller.phase().type !== "ready") return false

    stopActive(true)
    const attempt = ++attemptCounter
    const connectionID = uuid()
    const outcome = Promise.withResolvers<boolean>()
    let settled = false
    const settle = (ok: boolean) => {
      if (settled) return
      settled = true
      outcome.resolve(ok)
    }

    let stopEvents = () => {}
    const entry: ActiveAttachment = {
      attempt,
      serverKey: input.serverKey,
      directory,
      sessionID: input.sessionID,
      connectionID,
      off: () => stopEvents(),
      detach: () => {
        void rpcCall(ctx, directory, "detach", { sessionID: input.sessionID, connectionID }).catch(() => undefined)
      },
      settle,
      ready: outcome.promise,
    }
    entry.timer = setTimeout(() => settle(false), 15_000)
    active = entry
    setTarget({
      serverKey: input.serverKey,
      directory,
      sessionID: input.sessionID,
      connectionID,
      phase: "attaching",
    })

    stopEvents = subscribeControl(ctx, (data) => {
      if (active?.attempt !== attempt) return
      if (data.connectionID !== connectionID) return
      if (data.type === "attached") {
        updateTarget(attempt, { phase: "attached", error: undefined })
        settle(true)
        return
      }
      if (data.type === "command") {
        void handleCommand(entry, ctx, data.requestID, data.action)
      }
    })

    void rpcCall<"closed" | "replaced">(ctx, directory, "attach", {
      sessionID: input.sessionID,
      connectionID,
      version: 1,
    }).then(
      (value) => {
        if (active?.attempt !== attempt) return
        settle(false)
        updateTarget(attempt, {
          phase: "error",
          error: value === "replaced" ? "replaced" : "closed",
        })
      },
      (error) => {
        if (active?.attempt !== attempt) return
        settle(false)
        updateTarget(attempt, { phase: "error", error: errorCode(error) })
      },
    )

    return outcome.promise
  }

  function deactivateSession(sessionID?: string) {
    if (!active) {
      if (!sessionID) setTarget(undefined)
      return
    }
    if (sessionID && active.sessionID !== sessionID) return
    stopActive(true)
    setTarget(undefined)
  }

  async function sendPrompt(input: { serverKey: ServerConnection.Key; directory: string; text: string }) {
    const ctx = global.serverCtx(input.serverKey)
    if (!ctx) throw new Error("Server is not connected.")
    const directory = normalizeDirectory(input.serverKey, input.directory)
    setEnabledFlag(input.serverKey, directory, true)

    const current = untrack(target)
    let sessionID: string | undefined
    if (
      current &&
      active &&
      active.serverKey === input.serverKey &&
      active.sessionID === current.sessionID &&
      active.directory === directory
    ) {
      sessionID = current.sessionID
    } else {
      const listed = await ctx.sdk.api.session
        .list({ directory, limit: 20, archived: false })
        .then((response) => response.data)
        .catch(() => [])
      const withModel = listed.filter((session) => !!session.model)
      const latest = withModel.find((session) => session.outcome !== "failed") ?? withModel[0]
      const recent = global.models.recent()[0]
      const configured = await ctx.sdk.api.model
        .default({ location: { directory } })
        .then((response) => response.data)
        .catch(() => null)
      const candidates = [
        recent ? { id: recent.modelID, providerID: recent.providerID } : undefined,
        configured ? { id: configured.modelID ?? configured.id, providerID: configured.providerID } : undefined,
        latest?.model,
      ].filter(
        (item): item is { id: string; providerID: string } => !!item?.id && !!item.providerID,
      )
      const catalog = ctx.data.location.model.list({ directory }) ?? []
      const model =
        candidates.find(
          (item) =>
            catalog.some(
              (entry) => entry.providerID === item.providerID && entry.id === item.id && entry.capabilities.tools,
            ),
        ) ??
        candidates[0] ??
        latest?.model
      const created = ctx.data.session.create({
        location: { directory },
        ...(model ? { model } : {}),
        ...(latest?.agent ? { agent: latest.agent } : {}),
      })
      sessionID = created.id
      await created.request
    }

    const connected = await activateSession({ serverKey: input.serverKey, directory, sessionID })
    if (!connected) throw new Error("Canvas could not attach to the session.")
    await ctx.data.session.prompt({ sessionID, text: input.text })
  }

  createEffect(
    on(
      () => target()?.sessionID,
      (sessionID) => {
        if (!sessionID) return
        const current = untrack(target)
        if (!current) return
        const ctx = global.serverCtx(current.serverKey)
        if (!ctx) return
        void ctx.data.session.sync(sessionID).catch(() => undefined)
        void ctx.data.session.message.sync(sessionID).catch(() => undefined)
      },
    ),
  )

  const messages = createMemo<CanvasMessageItem[]>(() => {
    const current = target()
    if (!current) return []
    const ctx = global.serverCtx(current.serverKey)
    if (!ctx) return []
    const list = ctx.data.session.message.list(current.sessionID)
    const items: CanvasMessageItem[] = []
    for (const message of list) {
      if (message.type === "user") {
        if (message.text) {
          items.push({ id: message.id, role: "user", kind: "text", text: message.text })
        }
        continue
      }
      if (message.type !== "assistant") continue
      message.content.forEach((part, index) => {
        if (part.type === "text") {
          if (part.text) {
            items.push({
              id: `${message.id}:text:${index}`,
              role: "assistant",
              kind: "text",
              text: part.text,
            })
          }
          return
        }
        if (part.type === "tool") {
          const input = (part.state.input ?? {}) as Record<string, unknown>
          const action = input.action as Record<string, unknown> | undefined
          const detail =
            typeof action?.command === "string"
              ? action.command
              : typeof input.command === "string"
                ? input.command
                : undefined
          items.push({
            id: `${message.id}:tool:${part.id}`,
            role: "assistant",
            kind: "tool",
            tool: part.name,
            detail,
            status: part.state.status,
          })
        }
      })
    }
    return items
  })

  createEffect(() => {
    pinCanvasSession(target()?.sessionID)
  })

  onCleanup(() => {
    attemptCounter++
    stopActive(true)
    pinCanvasSession(undefined)
  })

  const value: CanvasContextValue = {
    controller,
    projects,
    project,
    target,
    messages,
    enabled,
    setProjectEnabled,
    selectProject,
    activateSession,
    deactivateSession,
    sendPrompt,
  }

  return <CanvasContext.Provider value={value}>{props.children}</CanvasContext.Provider>
}
