import { batch, createSignal, onCleanup, onMount } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { uuid } from "@opencode/util/uuid"
import type { Canvas } from "@opencode/plugin-canvas/rpc"
import {
  bootEngine,
  errorText,
  newEngine,
  type Camera,
  type EngineEnvelope,
  type EngineHandle,
  type EngineStatus,
  type LayerTree,
  type PageSummary,
  type PointerEnvelope,
  type RenderEnvelope,
  type SaveResult,
  type ViewEnvelope,
} from "./engine"
import { CANVAS_BOOTING, transitionCanvas, type CanvasEvent, type CanvasPhase } from "./machine"
import {
  decodeBase64,
  deleteDocument as removeStoredDocument,
  downloadDocument,
  lastDocumentId,
  listDocuments,
  pickDocumentFile,
  readDocument,
  rememberDocument,
  writeDocument,
  type CanvasDocumentSummary,
} from "./storage"

export type RightTab = "design" | "prototype" | "inspect" | "ai"
export type SaveState = "idle" | "saving" | "saved"
export type CanvasActionResult = { ok: true; result: unknown } | { ok: false; error: string }
export type CanvasNotice = { kind: "error" | "info"; message: string }
export type ImageScaleMode = "fill" | "fit" | "crop" | "tile"
export type ComponentSummary = { id: number; name: string; type: string; page?: number; instances?: number; folder?: string }
export type NodeInfo = {
  id: number
  name?: string
  type?: string
  x?: number
  y?: number
  width?: number
  height?: number
  rotation?: number
  visible?: boolean
  characters?: string
  fontSize?: number
  fontFamily?: string
  fills?: unknown[]
  interactions?: unknown[]
}

type CanvasUi = {
  status: EngineStatus | undefined
  layers: LayerTree | null
  camera: Camera
  pages: PageSummary[]
  components: ComponentSummary[]
  documents: CanvasDocumentSummary[]
  activeId: string | undefined
  activeName: string
  rightTab: RightTab
  saveState: SaveState
  savedBytes: number
  savedAt: number
  paintTick: number
  showShortcuts: boolean
  notice: CanvasNotice | undefined
  collapsed: Record<number, boolean>
  pointerActive: boolean
  revision: number
}

const POINTER_DOWN = 0
const POINTER_MOVE = 1
const POINTER_UP = 2
const POINTER_HOVER = 3

const MIN_ZOOM = 0.02
const MAX_ZOOM = 256

const INITIAL_CAMERA: Camera = { cx: 0, cy: 0, zoom: 1, vw: 800, vh: 600 }

function parse<T>(raw: string) {
  return JSON.parse(raw) as T
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function editableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT"
}

function base64Of(bytes: Uint8Array) {
  let binary = ""
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

export function createCanvasController() {
  const [ui, setUi] = createStore<CanvasUi>({
    status: undefined,
    layers: null,
    camera: INITIAL_CAMERA,
    pages: [],
    components: [],
    documents: [],
    activeId: undefined,
    activeName: "",
    rightTab: "design",
    saveState: "idle",
    savedBytes: 0,
    savedAt: 0,
    paintTick: 0,
    showShortcuts: false,
    notice: undefined,
    collapsed: {},
    pointerActive: false,
    revision: 0,
  })
  const [phase, setPhase] = createSignal<CanvasPhase>(CANVAS_BOOTING)

  let engine: EngineHandle | undefined
  let memory: WebAssembly.Memory | undefined
  let canvas: HTMLCanvasElement | undefined
  let resizeObserver: ResizeObserver | undefined
  let detachCanvasListeners: (() => void) | undefined
  let frameRequest = 0
  let frameFallback: ReturnType<typeof setTimeout> | undefined
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  let bootAttempt = 0
  let pointerDown = false
  let spaceHeld = false
  let saving = false
  let active = false
  // Hotkeys only while the Canvas route is on screen; the engine itself outlives the route.
  let viewMounted = false
  let starting: Promise<void> | undefined
  let size = { width: 0, height: 0 }
  let pendingFit = false

  const dispatch = (event: CanvasEvent) => setPhase((current) => transitionCanvas(current, event))

  function setNotice(kind: CanvasNotice["kind"], message: string) {
    if (noticeTimer) clearTimeout(noticeTimer)
    setUi("notice", { kind, message })
    noticeTimer = setTimeout(() => setUi("notice", undefined), 5000)
  }

  function storeStatus(status: EngineStatus | undefined) {
    if (!status) return
    setUi("status", reconcile(status))
    if (canvas) canvas.dataset.tool = status.tool
  }

  function storeLayers(layers: LayerTree | null | undefined) {
    if (!layers) return
    setUi("layers", reconcile(layers))
    // Reconcile mutates the tree in place; the counter tells property panels the selected node changed.
    setUi("revision", (value) => value + 1)
  }

  function applyEnvelope<T>(env: EngineEnvelope<T>) {
    if (!env.ok) {
      setNotice("error", env.error ?? "engine command failed")
      return false
    }
    storeStatus(env.status)
    storeLayers(env.layers)
    refreshComponents()
    return true
  }

  function readCamera() {
    if (!engine) return undefined
    const env = parse<ViewEnvelope>(engine.view())
    if (!env.ok || !env.view) return undefined
    const camera: Camera = { cx: env.view.cx, cy: env.view.cy, zoom: env.view.zoom, vw: env.view.vw, vh: env.view.vh }
    setUi("camera", camera)
    return camera
  }

  function lightCommand(id: string, params?: Record<string, unknown>) {
    if (!engine) return undefined
    const env = parse<{ ok: boolean; result?: unknown; error?: string }>(
      engine.light_command(id, params ? JSON.stringify(params) : "{}"),
    )
    if (!env.ok) {
      setNotice("error", env.error ?? id)
      return undefined
    }
    return env.result
  }

  function refreshTree() {
    if (!engine) return
    const env = parse<EngineEnvelope>(engine.status())
    applyEnvelope(env)
  }

  function refreshPages() {
    if (!engine) return
    const env = parse<{ ok: boolean; pages?: PageSummary[]; error?: string }>(engine.pages())
    if (env.ok && env.pages) setUi("pages", reconcile(env.pages))
  }

  function refreshComponents() {
    if (!engine) return
    const env = parse<{ ok: boolean; result?: unknown; error?: string }>(engine.light_command("component.list", "{}"))
    if (env.ok && Array.isArray(env.result)) setUi("components", reconcile(env.result as ComponentSummary[]))
  }

  async function refreshDocuments() {
    const docs = await listDocuments()
    setUi("documents", reconcile(docs))
  }

  function cancelRender() {
    if (frameRequest) {
      cancelAnimationFrame(frameRequest)
      frameRequest = 0
    }
    if (frameFallback) {
      clearTimeout(frameFallback)
      frameFallback = undefined
    }
  }

  function requestRender() {
    if (frameRequest || frameFallback) return
    // Occluded webviews stop firing rAF entirely; the timer keeps the canvas alive there.
    frameFallback = setTimeout(() => {
      frameFallback = undefined
      paint()
    }, 60)
    frameRequest = requestAnimationFrame(paint)
  }

  function paint() {
    if (frameRequest) cancelAnimationFrame(frameRequest)
    frameRequest = 0
    if (frameFallback) {
      clearTimeout(frameFallback)
      frameFallback = undefined
    }
    if (!engine || !memory || !canvas) return
    // ResizeObserver delivery is tied to rendering frames, so measure directly each paint.
    const rect = canvas.getBoundingClientRect()
    const width = Math.round(rect.width)
    const height = Math.round(rect.height)
    if (width < 1 || height < 1) return
    if (width !== size.width || height !== size.height) size = { width, height }
    let camera = readCamera()
    if (!camera) {
      setNotice("error", "camera unavailable")
      return
    }
    if (Math.abs(camera.vw - width) > 0.5 || Math.abs(camera.vh - height) > 0.5) {
      lightCommand("view.set", { vw: width, vh: height })
      camera.vw = width
      camera.vh = height
    }
    if (pendingFit) {
      pendingFit = false
      lightCommand("view.zoomFit")
      camera = readCamera() ?? camera
    }
    const dpr = window.devicePixelRatio || 1
    const pixelWidth = Math.max(1, Math.round(width * dpr))
    const pixelHeight = Math.max(1, Math.round(height * dpr))
    const ox = camera.cx - width / (2 * camera.zoom)
    const oy = camera.cy - height / (2 * camera.zoom)
    const rendered = parse<RenderEnvelope>(
      engine.render(pixelWidth, pixelHeight, ox, oy, camera.zoom * dpr, 0),
    )
    if (!rendered.ok || !rendered.width || !rendered.height) {
      setNotice("error", rendered.error ?? "render failed")
      return
    }
    if (canvas.width !== rendered.width) canvas.width = rendered.width
    if (canvas.height !== rendered.height) canvas.height = rendered.height
    const pixels = new Uint8ClampedArray(memory.buffer, engine.frame_ptr(), engine.frame_len())
    const image = new ImageData(pixels, rendered.width, rendered.height)
    const context = canvas.getContext("2d")
    context?.putImageData(image, 0, 0)
    setUi("paintTick", ui.paintTick + 1)
  }

  //shortcut: fit-to-bounds preview only, upgrade when pan/zoom for the mini viewport is needed beyond pan offset
  function renderPreview(target: HTMLCanvasElement, width: number, height: number, panX = 0, panY = 0) {
    if (!engine || !memory || width < 1 || height < 1) return false
    const nodes = ui.layers?.nodes ?? []
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity
    for (const node of nodes) {
      if (!node.bounds) continue
      minX = Math.min(minX, node.bounds.x)
      minY = Math.min(minY, node.bounds.y)
      maxX = Math.max(maxX, node.bounds.x + node.bounds.w)
      maxY = Math.max(maxY, node.bounds.y + node.bounds.h)
    }
    if (!Number.isFinite(minX)) return false
    const pad = 24
    const bw = Math.max(1, maxX - minX) + pad * 2
    const bh = Math.max(1, maxY - minY) + pad * 2
    const zoom = clamp(Math.min(width / bw, height / bh), MIN_ZOOM, MAX_ZOOM)
    const cx = (minX + maxX) / 2 + panX
    const cy = (minY + maxY) / 2 + panY
    const rendered = parse<RenderEnvelope>(engine.render(width, height, cx - width / (2 * zoom), cy - height / (2 * zoom), zoom, 0))
    if (!rendered.ok || !rendered.width || !rendered.height) return false
    if (target.width !== rendered.width) target.width = rendered.width
    if (target.height !== rendered.height) target.height = rendered.height
    const pixels = new Uint8ClampedArray(memory.buffer, engine.frame_ptr(), engine.frame_len())
    target.getContext("2d")?.putImageData(new ImageData(pixels, rendered.width, rendered.height), 0, 0)
    return true
  }

  function syncViewport() {
    if (!engine || size.width < 1 || size.height < 1) return
    lightCommand("view.set", { vw: size.width, vh: size.height })
  }

  function applyPendingFit() {
    if (!pendingFit || !engine || size.width < 1 || size.height < 1) return
    pendingFit = false
    syncViewport()
    lightCommand("view.zoomFit")
    readCamera()
  }

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = undefined
      void saveCurrent()
    }, 800)
  }

  async function saveCurrent(force = false) {
    if (!engine || !ui.activeId || saving) return
    if (!force && !ui.status?.dirty) return
    saving = true
    const id = ui.activeId
    const name = ui.status?.document ?? ui.activeName
    setUi("saveState", "saving")
    const env = parse<EngineEnvelope<SaveResult>>(engine.save())
    if (!env.ok || !env.result) {
      saving = false
      setUi("saveState", "idle")
      setNotice("error", env.error ?? "save failed")
      return
    }
    const bytes = decodeBase64(env.result.data)
    try {
      await writeDocument({ id, name, bytes, updatedAt: Date.now() })
      if (engine && ui.activeId === id) {
        const marked = parse<EngineEnvelope>(engine.mark_saved())
        applyEnvelope(marked)
        batch(() => {
          setUi("saveState", "saved")
          setUi("savedBytes", bytes.length)
          setUi("savedAt", Date.now())
        })
      }
      void refreshDocuments()
    } catch (error) {
      setUi("saveState", "idle")
      setNotice("error", errorText(error))
    } finally {
      saving = false
    }
  }

  async function flushSave() {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = undefined
    }
    await saveCurrent()
  }

  async function loadInterFont() {
    if (!engine) return
    const response = await fetch(`${window.location.origin}/assets/Inter.ttf`)
    if (!response.ok) return
    engine.load_font(new Uint8Array(await response.arrayBuffer()))
  }

  function openIntoEngine(name: string, bytes: Uint8Array) {
    if (!engine) return undefined
    return parse<EngineEnvelope>(engine.open(name, bytes))
  }

  function afterOpen(fit: boolean) {
    syncViewport()
    if (fit) {
      if (size.width >= 1 && size.height >= 1) lightCommand("view.zoomFit")
      else pendingFit = true
    } else {
      pendingFit = false
    }
    readCamera()
    refreshTree()
    refreshPages()
    batch(() => {
      setUi("saveState", "saved")
      setUi("savedAt", Date.now())
    })
    requestRender()
  }

  async function createDocument() {
    if (!engine) return
    const env = parse<EngineEnvelope>(engine.command("file.new", "{}"))
    if (!applyEnvelope(env)) return
    const id = uuid()
    setUi("activeId", id)
    setUi("activeName", env.status?.document ?? "Untitled")
    setUi("collapsed", reconcile({}))
    rememberDocument(id)
    afterOpen(false)
    await saveCurrent(true)
    await refreshDocuments()
  }

  async function openStoredDocument(id: string) {
    if (id === ui.activeId || !engine) return true
    await flushSave()
    const record = await readDocument(id)
    if (!record) {
      setNotice("error", `Document ${id} is missing`)
      await refreshDocuments()
      return false
    }
    const next = newEngine()
    const env = parse<EngineEnvelope>(next.open(record.name, record.bytes))
    if (!env.ok) {
      next.free()
      setNotice("error", env.error ?? "could not open document")
      return false
    }
    cancelRender()
    engine.free()
    engine = next
    storeStatus(env.status)
    storeLayers(env.layers)
    setUi("collapsed", reconcile({}))
    setUi("activeId", id)
    setUi("activeName", record.name)
    rememberDocument(id)
    afterOpen(true)
    return true
  }

  async function newDocument() {
    if (!engine) return
    await flushSave()
    const next = newEngine()
    cancelRender()
    engine.free()
    engine = next
    await createDocument()
  }

  async function removeDocument(id: string) {
    await removeStoredDocument(id)
    const docs = await listDocuments()
    setUi("documents", reconcile(docs))
    if (ui.activeId !== id) return
    // Drop the active identity first so a pending save cannot recreate the deleted record.
    setUi("activeId", undefined)
    rememberDocument(undefined)
    if (docs[0]) {
      const opened = await openStoredDocument(docs[0].id)
      if (opened) return
    }
    if (!engine) {
      engine = newEngine()
    } else {
      const next = newEngine()
      engine.free()
      engine = next
    }
    await createDocument()
  }

  async function importDocument() {
    const file = await pickDocumentFile()
    if (!file || !engine) return
    const bytes = new Uint8Array(await file.arrayBuffer())
    const id = uuid()
    const name = file.name.replace(/\.figcraft$/i, "") || "Untitled"
    await writeDocument({ id, name, bytes, updatedAt: Date.now() })
    await refreshDocuments()
    const opened = await openStoredDocument(id)
    if (!opened) {
      await removeStoredDocument(id)
      rememberDocument(ui.activeId)
      await refreshDocuments()
    }
  }

  function exportDocument() {
    if (!engine) return
    const env = parse<EngineEnvelope<SaveResult>>(engine.save())
    if (!env.ok || !env.result) {
      setNotice("error", env.error ?? "export failed")
      return
    }
    downloadDocument(env.result.name, decodeBase64(env.result.data))
  }

  function run(id: string, params?: Record<string, unknown>) {
    if (!engine) return false
    const env = parse<EngineEnvelope>(engine.command(id, params ? JSON.stringify(params) : "{}"))
    const ok = applyEnvelope(env)
    if (!ok) return false
    readCamera()
    refreshPages()
    requestRender()
    if (ui.status?.dirty) scheduleSave()
    return true
  }

  function feedPointer(kind: number, event: PointerEvent) {
    if (!engine || !canvas) return
    const camera = readCamera()
    if (!camera) return
    const rect = canvas.getBoundingClientRect()
    const sx = event.clientX - rect.left
    const sy = event.clientY - rect.top
    const ox = camera.cx - camera.vw / (2 * camera.zoom)
    const oy = camera.cy - camera.vh / (2 * camera.zoom)
    const x = ox + sx / camera.zoom
    const y = oy + sy / camera.zoom
    const mods =
      (event.shiftKey ? 1 : 0) |
      (event.altKey ? 2 : 0) |
      (event.metaKey ? 4 : 0) |
      (event.ctrlKey ? 8 : 0) |
      (spaceHeld ? 16 : 0)
    const env = parse<PointerEnvelope>(engine.pointer(kind, x, y, camera.zoom, mods, sx, sy))
    if (!env.ok) {
      setNotice("error", env.error ?? "pointer event failed")
      return
    }
    storeStatus(env.status)
    readCamera()
    requestRender()
  }

  function onPointerDown(event: PointerEvent) {
    if (!canvas || event.button !== 0) return
    pointerDown = true
    setUi("pointerActive", true)
    try {
      canvas.setPointerCapture(event.pointerId)
    } catch {
      // Capture is optional: synthetic events and some webviews refuse it.
    }
    feedPointer(POINTER_DOWN, event)
  }

  function onPointerMove(event: PointerEvent) {
    if (!pointerDown) {
      feedPointer(POINTER_HOVER, event)
      return
    }
    feedPointer(POINTER_MOVE, event)
  }

  function finishPointer(event: PointerEvent) {
    if (!pointerDown || !canvas) return
    pointerDown = false
    setUi("pointerActive", false)
    try {
      canvas.releasePointerCapture(event.pointerId)
    } catch {
      // Already released.
    }
    feedPointer(POINTER_UP, event)
    refreshTree()
    if (ui.status?.dirty) scheduleSave()
  }

  function onWheel(event: WheelEvent) {
    if (!engine || !canvas) return
    event.preventDefault()
    const camera = readCamera()
    if (!camera) return
    const rect = canvas.getBoundingClientRect()
    const sx = event.clientX - rect.left
    const sy = event.clientY - rect.top
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? camera.vh : 1
    const dx = event.deltaX * unit
    const dy = event.deltaY * unit
    if (event.ctrlKey || event.metaKey) {
      const zoom = clamp(camera.zoom * Math.exp(-dy * 0.002), MIN_ZOOM, MAX_ZOOM)
      const px = camera.cx + (sx - camera.vw / 2) / camera.zoom
      const py = camera.cy + (sy - camera.vh / 2) / camera.zoom
      lightCommand("view.set", {
        zoom,
        cx: px + (camera.cx - px) * (camera.zoom / zoom),
        cy: py + (camera.cy - py) * (camera.zoom / zoom),
      })
    } else {
      lightCommand("view.set", { cx: camera.cx - dx / camera.zoom, cy: camera.cy - dy / camera.zoom })
    }
    readCamera()
    requestRender()
  }

  function attachCanvas(element: HTMLCanvasElement | undefined) {
    detachCanvasListeners?.()
    detachCanvasListeners = undefined
    resizeObserver?.disconnect()
    resizeObserver = undefined
    canvas = element
    if (!element) return
    const rect = element.getBoundingClientRect()
    if (rect.width >= 1 && rect.height >= 1) {
      size = { width: Math.round(rect.width), height: Math.round(rect.height) }
      applyPendingFit()
    }
    const down = (event: PointerEvent) => onPointerDown(event)
    const move = (event: PointerEvent) => onPointerMove(event)
    const up = (event: PointerEvent) => finishPointer(event)
    const cancel = (event: PointerEvent) => finishPointer(event)
    const wheel = (event: WheelEvent) => onWheel(event)
    const menu = (event: Event) => event.preventDefault()
    element.addEventListener("pointerdown", down)
    element.addEventListener("pointermove", move)
    element.addEventListener("pointerup", up)
    element.addEventListener("pointercancel", cancel)
    element.addEventListener("wheel", wheel, { passive: false })
    element.addEventListener("contextmenu", menu)
    detachCanvasListeners = () => {
      element.removeEventListener("pointerdown", down)
      element.removeEventListener("pointermove", move)
      element.removeEventListener("pointerup", up)
      element.removeEventListener("pointercancel", cancel)
      element.removeEventListener("wheel", wheel)
      element.removeEventListener("contextmenu", menu)
    }
    resizeObserver = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect
      if (!box || box.width < 1 || box.height < 1) return
      size = { width: Math.round(box.width), height: Math.round(box.height) }
      if (pendingFit) applyPendingFit()
      else syncViewport()
      requestRender()
    })
    resizeObserver.observe(element)
    requestRender()
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (!active || !viewMounted || editableTarget(event.target)) return
    const mod = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()
    if (event.code === "Space") {
      spaceHeld = true
      event.preventDefault()
      return
    }
    if (mod && key === "z") {
      event.preventDefault()
      run(event.shiftKey ? "edit.redo" : "edit.undo")
      return
    }
    if (mod && key === "a") {
      event.preventDefault()
      run("select.all")
      return
    }
    if (mod && event.key === "=") {
      event.preventDefault()
      run("view.zoomIn")
      return
    }
    if (mod && event.key === "-") {
      event.preventDefault()
      run("view.zoomOut")
      return
    }
    if (mod) return
    if (event.shiftKey && event.code === "Digit1") {
      event.preventDefault()
      run("view.zoomFit")
      return
    }
    if (event.shiftKey && event.code === "Digit2") {
      event.preventDefault()
      run("view.zoomSelection")
      return
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      const selection = ui.status?.selection ?? []
      if (selection.length === 0) return
      event.preventDefault()
      run("edit.delete", { ids: selection })
      return
    }
    if (event.key === "Escape") {
      if (ui.showShortcuts) {
        setUi("showShortcuts", false)
        return
      }
      run("select.none")
      return
    }
    if (event.key === "?") {
      event.preventDefault()
      setUi("showShortcuts", !ui.showShortcuts)
      return
    }
    if (event.key.startsWith("Arrow")) {
      const selection = ui.status?.selection ?? []
      if (selection.length === 0) return
      event.preventDefault()
      const step = event.shiftKey ? 10 : 1
      const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0
      const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0
      for (const id of selection) {
        const node = ui.layers?.nodes.find((item) => item.id === id)
        const info = inspectNode(id)
        const x = info?.x ?? node?.bounds?.x
        const y = info?.y ?? node?.bounds?.y
        if (x === undefined || y === undefined) continue
        run("node.set", { id, props: { x: x + dx, y: y + dy } })
      }
      return
    }
    if (key === "v") return void run("tool.move")
    if (key === "f") return void run("tool.frame")
    if (key === "r") return void run("tool.rectangle")
    if (key === "o") return void run("tool.ellipse")
    if (key === "t") return void run("tool.text")
    if (key === "p") return void run("tool.pen")
    if (key === "h" && !spaceHeld) return void run("tool.hand")
  }

  function handleKeyUp(event: KeyboardEvent) {
    if (event.code === "Space") spaceHeld = false
  }

  function handleBlur() {
    spaceHeld = false
  }

  async function start() {
    const attempt = ++bootAttempt
    dispatch({ type: "retry" })
    try {
      const mem = await bootEngine()
      if (attempt !== bootAttempt) return
      memory = mem
      const opened = newEngine()
      engine = opened
      await loadInterFont()
      if (attempt !== bootAttempt) return
      const docs = await listDocuments()
      setUi("documents", reconcile(docs))
      const wanted = lastDocumentId()
      const chosen = docs.find((item) => item.id === wanted) ?? docs[0]
      const record = chosen ? await readDocument(chosen.id) : undefined
      if (attempt !== bootAttempt) return
      if (chosen && record) {
        const env = openIntoEngine(record.name, record.bytes)
        if (env?.ok) {
          applyEnvelope(env)
          setUi("activeId", chosen.id)
          setUi("activeName", record.name)
          rememberDocument(chosen.id)
          active = true
          dispatch({ type: "loaded" })
          afterOpen(true)
          return
        }
        if (env && !env.ok) setNotice("error", env.error ?? "could not open document")
      }
      active = true
      dispatch({ type: "loaded" })
      await createDocument()
    } catch (error) {
      if (attempt !== bootAttempt) return
      active = false
      dispatch({ type: "failed", message: errorText(error) })
    }
  }

  function ensureStarted() {
    if (engine && phase().type === "ready") return Promise.resolve()
    if (starting) return starting
    const run = start().finally(() => {
      if (starting === run) starting = undefined
    })
    starting = run
    return run
  }

  function retry() {
    if (phase().type !== "failed") return
    void ensureStarted()
  }

  function setViewMounted(mounted: boolean) {
    viewMounted = mounted
    if (!mounted) {
      pointerDown = false
      spaceHeld = false
      setUi("pointerActive", false)
    }
  }

  async function executeAction(action: Canvas.Action): Promise<CanvasActionResult> {
    await ensureStarted()
    if (!engine) return { ok: false, error: "Canvas engine is not available." }
    if (action.type === "snapshot") {
      refreshTree()
      refreshPages()
      const camera = readCamera() ?? ui.camera
      const status = ui.status
      if (!status) return { ok: false, error: "Canvas status is not available." }
      return {
        ok: true,
        result: {
          status,
          pages: ui.pages,
          layerCount: ui.layers?.nodes.length ?? 0,
          view: { cx: camera.cx, cy: camera.cy, zoom: camera.zoom, vw: camera.vw, vh: camera.vh },
          documentId: ui.activeId ?? null,
        },
      }
    }
    if (action.type === "layers") {
      refreshTree()
      refreshPages()
      if (!ui.layers) return { ok: false, error: "Canvas layer tree is not available." }
      return { ok: true, result: { page: ui.layers.page, name: ui.layers.name, nodes: ui.layers.nodes } }
    }
    if (action.command === "layout.stack") {
      const stacked = layoutStack((action.params ?? {}) as Record<string, unknown>)
      if (!stacked.ok) return { ok: false, error: stacked.error }
      readCamera()
      refreshPages()
      requestRender()
      if (ui.status?.dirty) scheduleSave()
      return { ok: true, result: stacked.result }
    }
    const env = parse<EngineEnvelope>(
      engine.command(action.command, action.params === undefined ? "{}" : JSON.stringify(action.params)),
    )
    const ok = applyEnvelope(env)
    if (!ok) return { ok: false, error: env.error ?? "Engine command failed." }
    readCamera()
    refreshPages()
    requestRender()
    if (ui.status?.dirty) scheduleSave()
    return { ok: true, result: env.result ?? null }
  }

  function setRightTab(tab: RightTab) {
    setUi("rightTab", tab)
  }

  function toggleCollapsed(id: number) {
    setUi("collapsed", id, !ui.collapsed[id])
  }

  function selectNode(id: number, additive: boolean) {
    if (!additive) {
      run("select.set", { ids: [id] })
      return
    }
    const current = ui.status?.selection ?? []
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    run("select.set", { ids: next })
  }

  function renameSelection(name: string) {
    const selection = ui.status?.selection ?? []
    if (selection.length === 0) return
    run("object.rename", { ids: selection, name })
  }

  function toggleVisible(id: number) {
    const node = ui.layers?.nodes.find((item) => item.id === id)
    if (!node) return
    run("object.toggleVisible", { ids: [id], visible: !node.visible })
  }

  function setSelectionVisible(visible: boolean) {
    const ids = ui.status?.selection ?? []
    if (ids.length === 0) return
    run("object.toggleVisible", { ids, visible })
  }

  function setSelectionLocked(locked: boolean) {
    const ids = ui.status?.selection ?? []
    if (ids.length === 0) return
    run("object.toggleLock", { ids, locked })
  }

  function toggleLock(id: number) {
    const node = ui.layers?.nodes.find((item) => item.id === id)
    if (!node) return
    run("object.toggleLock", { ids: [id], locked: !node.locked })
  }

  function setAllCollapsed(collapsed: boolean) {
    const next: Record<number, boolean> = {}
    if (collapsed) {
      for (const node of ui.layers?.nodes ?? []) {
        if (node.children.length > 0) next[node.id] = true
      }
    }
    setUi("collapsed", reconcile(next))
  }

  async function renameDocument(id: string, name: string) {
    const trimmed = name.trim()
    if (!trimmed) return
    const record = await readDocument(id)
    if (!record) return
    await writeDocument({ ...record, name: trimmed })
    if (ui.activeId === id) setUi("activeName", trimmed)
    await refreshDocuments()
  }

  function exportPNG() {
    const target = document.createElement("canvas")
    if (!renderPreview(target, 1600, 1000)) return false
    target.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = `${ui.activeName || "canvas"}.png`
      anchor.click()
      URL.revokeObjectURL(url)
    }, "image/png")
    return true
  }

  //shortcut: one-shot arrange of siblings, upgrade to a layout mode when the engine grows constraints
  function layoutStack(params: Record<string, unknown>) {
    refreshTree()
    const nodes = ui.layers?.nodes ?? []
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const parentID = typeof params.parent === "number" ? params.parent : undefined
    const ids = Array.isArray(params.ids)
      ? params.ids.filter((id): id is number => typeof id === "number")
      : (ui.status?.selection ?? [])
    const items = ids
      .map((id) => byId.get(id))
      .filter((node) => !!node?.bounds)
      .sort((a, b) => (a!.bounds!.x - b!.bounds!.x) || (a!.bounds!.y - b!.bounds!.y))
    if (items.length < 2) return { ok: false as const, error: "layout.stack needs at least two layers with bounds." }
    const parent = parentID !== undefined ? byId.get(parentID) : undefined
    const gap = typeof params.gap === "number" ? params.gap : 16
    const vertical = params.direction === "column"
    let cursor = vertical
      ? (parent?.bounds?.y ?? items[0]!.bounds!.y)
      : (parent?.bounds?.x ?? items[0]!.bounds!.x)
    const start = cursor
    for (const node of items) {
      const bounds = node!.bounds!
      if (vertical) run("node.set", { id: node!.id, props: { x: parent?.bounds?.x ?? bounds.x, y: cursor } })
      else run("node.set", { id: node!.id, props: { x: cursor, y: parent?.bounds?.y ?? bounds.y } })
      cursor += (vertical ? bounds.h : bounds.w) + gap
    }
    return { ok: true as const, result: { arranged: items.length, from: start, to: cursor - gap } }
  }

  async function placeImage(file: File, mode: ImageScaleMode = "fill") {
    if (!engine) return false
    const data = base64Of(new Uint8Array(await file.arrayBuffer()))
    const params: Record<string, unknown> = { data, mode, name: file.name.replace(/\.[^.]+$/, "") || "Image" }
    const selection = ui.status?.selection ?? []
    if (selection.length === 1) {
      params.target = selection[0]
    } else {
      const camera = readCamera() ?? ui.camera
      const bitmap = await createImageBitmap(file).catch(() => undefined)
      if (bitmap) {
        const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height))
        const width = bitmap.width * scale
        const height = bitmap.height * scale
        bitmap.close()
        params.width = width
        params.height = height
        params.x = camera.cx - width / 2
        params.y = camera.cy - height / 2
      }
    }
    return run("image.place", params)
  }

  function pickImage(mode: ImageScaleMode = "fill") {
    const input = document.createElement("input")
    input.type = "file"
    input.accept = "image/*"
    input.onchange = () => {
      const file = input.files?.[0]
      if (file) void placeImage(file, mode)
    }
    input.click()
  }

  function setImageFillMode(id: number, index: number, mode: ImageScaleMode) {
    const paint = inspectNode(id)?.fills?.[index]
    if (!paint || typeof paint !== "object") return false
    return run("fill.set", {
      ids: [id],
      index,
      paint: { ...(paint as Record<string, unknown>), type: "image", scale_mode: mode },
    })
  }

  function createComponent() {
    const ids = ui.status?.selection ?? []
    if (ids.length === 0) return false
    const ok = run("component.create", { ids })
    if (ok) setNotice("info", "Component created")
    return ok
  }

  function placeComponent(component: ComponentSummary) {
    const camera = readCamera() ?? ui.camera
    return run("instance.create", { component: component.id, x: camera.cx - 40, y: camera.cy - 40 })
  }

  function detachSelection() {
    const ids = ui.status?.selection ?? []
    if (ids.length === 0) return false
    return run("component.detach", { ids })
  }

  function addPage() {
    run("page.add", {})
  }

  function selectPage(id: number) {
    run("page.select", { id })
  }

  function inspectNode(id: number): NodeInfo | undefined {
    const result = lightCommand("node.get", { id, depth: 0 })
    if (!result || typeof result !== "object") return undefined
    return result as NodeInfo
  }

  function setNodeProps(id: number, props: Record<string, unknown>) {
    return run("node.set", { id, props })
  }

  function setNodeText(id: number, characters: string) {
    return run("text.set", { id, characters })
  }

  function deleteSelection() {
    const selection = ui.status?.selection ?? []
    if (selection.length === 0) return
    run("edit.delete", { ids: selection })
  }

  function duplicateSelection() {
    if ((ui.status?.selection ?? []).length === 0) return
    run("edit.duplicate", {})
  }

  onMount(() => {
    window.addEventListener("keydown", handleKeyDown)
    window.addEventListener("keyup", handleKeyUp)
    window.addEventListener("blur", handleBlur)
  })

  onCleanup(() => {
    bootAttempt++
    active = false
    window.removeEventListener("keydown", handleKeyDown)
    window.removeEventListener("keyup", handleKeyUp)
    window.removeEventListener("blur", handleBlur)
    detachCanvasListeners?.()
    resizeObserver?.disconnect()
    cancelRender()
    if (saveTimer) clearTimeout(saveTimer)
    if (noticeTimer) clearTimeout(noticeTimer)
    const finishing = engine
    engine = undefined
    if (finishing) {
      if (ui.activeId && ui.status?.dirty) void saveCurrent().finally(() => finishing.free())
      else finishing.free()
    }
  })

  return {
    ui,
    phase,
    attachCanvas,
    ensureStarted,
    setViewMounted,
    renderPreview,
    executeAction,
    retry,
    run,
    setRightTab,
    toggleCollapsed,
    selectNode,
    renameSelection,
    toggleVisible,
    toggleLock,
    setSelectionVisible,
    setSelectionLocked,
    setAllCollapsed,
    renameDocument,
    exportPNG,
    inspectNode,
    setNodeProps,
    setNodeText,
    pickImage,
    placeImage,
    setImageFillMode,
    createComponent,
    placeComponent,
    detachSelection,
    addPage,
    selectPage,
    deleteSelection,
    duplicateSelection,
    newDocument,
    openStoredDocument,
    removeDocument,
    importDocument,
    exportDocument,
    saveCurrent,
  }
}

export type CanvasController = ReturnType<typeof createCanvasController>
