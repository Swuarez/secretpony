import { createEffect, createMemo, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useNavigate } from "@solidjs/router"
import { Icon } from "@opencode/ui/icon"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerConnection } from "@/runtime/server/registry"
import { useCanvas } from "./provider"

const POS_KEY = "opencode.canvas.mini"
const WIDTH = 348
const HEIGHT = 248

function loadPersisted() {
  try {
    const raw = localStorage.getItem(POS_KEY)
    if (!raw) return { x: -1, y: -1, min: false }
    const parsed = JSON.parse(raw) as { x?: number; y?: number; min?: boolean }
    return { x: parsed.x ?? -1, y: parsed.y ?? -1, min: parsed.min ?? false }
  } catch {
    return { x: -1, y: -1, min: false }
  }
}

function savePersisted(state: { x: number; y: number; min: boolean }) {
  try {
    localStorage.setItem(POS_KEY, JSON.stringify(state))
  } catch {
    // storage unavailable: position just does not persist
  }
}

export function CanvasMiniPreview(props: { serverKey: ServerConnection.Key; directory: string | undefined }) {
  const canvas = useCanvas()
  const language = useLanguage()
  const navigate = useNavigate()
  const controller = canvas.controller
  const initial = loadPersisted()
  const [state, setState] = createStore({ x: initial.x, y: initial.y, min: initial.min, panX: 0, panY: 0, busy: false })

  let frame: HTMLCanvasElement | undefined
  let card: HTMLDivElement | undefined
  let busyTimer: ReturnType<typeof setTimeout> | undefined

  const enabled = createMemo(() => (!!props.directory ? canvas.enabled(props.serverKey, props.directory) : false))
  const detached = createMemo(
    () =>
      enabled() &&
      (controller.phase().type !== "ready" || !canvas.target() || canvas.target()?.phase === "error"),
  )
  const title = createMemo(() => controller.ui.status?.document || controller.ui.activeName || language.t("canvas.title"))
  const statusText = createMemo(() => {
    if (state.busy) return language.t("canvas.mini.drawing")
    return controller.ui.status?.dirty || controller.ui.saveState === "saving"
      ? language.t("canvas.saving")
      : language.t("canvas.saved")
  })

  createEffect(() => {
    controller.ui.paintTick
    if (canvas.target()?.phase !== "attached") return
    setState("busy", true)
    if (busyTimer) clearTimeout(busyTimer)
    busyTimer = setTimeout(() => setState("busy", false), 1500)
  })
  onCleanup(() => {
    if (busyTimer) clearTimeout(busyTimer)
  })

  createEffect(() => {
    state.panX
    state.panY
    controller.ui.paintTick
    controller.ui.layers
    if (!frame || state.min || detached()) return
    controller.renderPreview(frame, 640, 400, state.panX, state.panY)
  })

  const persist = () => savePersisted({ x: state.x, y: state.y, min: state.min })

  const startDrag = (event: PointerEvent) => {
    if (!card || (event.target as HTMLElement).closest("button")) return
    event.preventDefault()
    const parent = card.parentElement?.getBoundingClientRect()
    const rect = card.getBoundingClientRect()
    const startX = event.clientX
    const startY = event.clientY
    const originX = parent ? rect.left - parent.left : rect.left
    const originY = parent ? rect.top - parent.top : rect.top
    const move = (current: PointerEvent) => {
      const maxX = Math.max(8, (parent?.width ?? rect.width) - WIDTH - 8)
      const maxY = Math.max(8, (parent?.height ?? rect.height) - 48)
      setState("x", Math.min(maxX, Math.max(8, originX + current.clientX - startX)))
      setState("y", Math.min(maxY, Math.max(8, originY + current.clientY - startY)))
    }
    const up = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      persist()
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  const panScale = () => {
    const nodes = controller.ui.layers?.nodes ?? []
    let minX = Infinity
    let maxX = -Infinity
    for (const node of nodes) {
      if (!node.bounds) continue
      minX = Math.min(minX, node.bounds.x)
      maxX = Math.max(maxX, node.bounds.x + node.bounds.w)
    }
    return Number.isFinite(minX) ? Math.max(1, maxX - minX) / 640 : 1
  }

  const startPan = (event: PointerEvent) => {
    event.preventDefault()
    const startX = event.clientX
    const startY = event.clientY
    const originX = state.panX
    const originY = state.panY
    const scale = panScale()
    let moved = 0
    const move = (current: PointerEvent) => {
      const dx = current.clientX - startX
      const dy = current.clientY - startY
      moved = Math.max(moved, Math.abs(dx) + Math.abs(dy))
      setState("panX", originX - dx * scale)
      setState("panY", originY - dy * scale)
    }
    const up = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      if (moved < 4) navigate("/canvas")
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  const anchor = () =>
    state.x >= 0
      ? { left: `${state.x}px`, top: `${state.y}px` }
      : { right: "16px", bottom: "104px" }

  const open = () => navigate("/canvas")

  return (
    <Show when={enabled()}>
      <Show
        when={state.min}
        fallback={
          <div
            ref={card}
            data-slot="canvas-mini-preview"
            role="region"
            aria-label={language.t("canvas.mini.region")}
            class="absolute z-40 flex flex-col overflow-hidden rounded-2xl border bg-v2-background-bg-layer-01 shadow-2xl"
            classList={{ "border-orange-400": state.busy, "border-v2-border-border-base": !state.busy }}
            style={{ width: `${WIDTH}px`, height: `${HEIGHT}px`, ...anchor() }}
          >
            <div
              class="flex h-9 shrink-0 cursor-grab touch-none items-center gap-2 border-b border-v2-border-border-base px-3 active:cursor-grabbing"
              onPointerDown={startDrag}
              title={language.t("canvas.mini.dragHint")}
            >
              <Icon name="outline-browser-annotate" size="small" class="shrink-0 text-v2-text-text-faint" />
              <span class="min-w-0 flex-1 truncate text-[13px] text-v2-text-text-base">{title()}</span>
              <span class="shrink-0 text-[11px] text-v2-text-text-faint">{statusText()}</span>
              <button
                type="button"
                class="flex size-6 shrink-0 items-center justify-center rounded-md text-v2-text-text-faint hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base"
                aria-label={language.t("canvas.mini.open")}
                title={language.t("canvas.mini.open")}
                onClick={open}
              >
                <Icon name="outline-expand" size="small" />
              </button>
              <button
                type="button"
                class="flex size-6 shrink-0 items-center justify-center rounded-md text-v2-text-text-faint hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base"
                aria-label={language.t("canvas.mini.minimize")}
                title={language.t("canvas.mini.minimize")}
                onClick={() => {
                  setState("min", true)
                  persist()
                }}
              >
                <Icon name="outline-chevron-down" size="small" />
              </button>
            </div>
            <Show
              when={!detached()}
              fallback={
                <div class="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
                  <p class="text-[12px] leading-5 text-v2-text-text-faint">{language.t("canvas.banner.detached")}</p>
                  <button
                    type="button"
                    class="rounded-md bg-v2-background-bg-layer-03 px-2.5 py-1 text-[12px] text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover"
                    onClick={open}
                  >
                    {language.t("canvas.banner.open")}
                  </button>
                </div>
              }
            >
              <div
                class="min-h-0 flex-1 cursor-grab touch-none active:cursor-grabbing"
                onPointerDown={startPan}
                onDblClick={() => setState({ panX: 0, panY: 0 })}
              >
                <canvas ref={frame} width={640} height={400} class="h-full w-full bg-v2-background-bg-base" />
              </div>
            </Show>
          </div>
        }
      >
        <button
          type="button"
          data-slot="canvas-mini-pill"
          aria-label={language.t("canvas.mini.restore")}
          title={language.t("canvas.mini.restore")}
          class="absolute z-40 flex h-9 items-center gap-2 rounded-full border border-v2-border-border-base bg-v2-background-bg-layer-01 px-3 text-[12px] text-v2-text-text-base shadow-xl"
          style={{ width: "224px", ...anchor() }}
          onClick={() => {
            setState("min", false)
            persist()
          }}
        >
          <Icon name="outline-browser-annotate" size="small" class="shrink-0 text-v2-text-text-faint" />
          <span class="min-w-0 flex-1 truncate text-left">{title()}</span>
          <span
            class="size-2 shrink-0 rounded-full"
            classList={{
              "bg-orange-400": state.busy || !!controller.ui.status?.dirty,
              "bg-v2-text-text-accent": !state.busy && !controller.ui.status?.dirty,
            }}
            aria-hidden="true"
          />
          <span class="shrink-0 text-v2-text-text-faint">{statusText()}</span>
        </button>
      </Show>
    </Show>
  )
}
