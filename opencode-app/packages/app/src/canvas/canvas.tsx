import { createMemo, For, onCleanup, onMount, Show } from "solid-js"
import { Loader } from "@opencode/ui/loader"
import { useLanguage } from "@/runtime/i18n/language"
import { LeftPanel, RightPanel } from "./panels"
import { useCanvas } from "./provider"
import { BottomToolbar, TopToolbar } from "./toolbar"

export function CanvasView() {
  const controller = useCanvas().controller
  const ui = controller.ui
  const language = useLanguage()

  onMount(() => {
    controller.setViewMounted(true)
    void controller.ensureStarted()
  })

  onCleanup(() => {
    controller.setViewMounted(false)
    controller.attachCanvas(undefined)
  })

  const booting = () => controller.phase().type === "booting"
  const failed = () => {
    const current = controller.phase()
    return current.type === "failed" ? current : undefined
  }

  const selectionBoxes = createMemo(() => {
    if (ui.pointerActive) return []
    const camera = ui.camera
    if (!camera.zoom) return []
    const nodes = ui.layers?.nodes ?? []
    const originX = camera.cx - camera.vw / (2 * camera.zoom)
    const originY = camera.cy - camera.vh / (2 * camera.zoom)
    return (ui.status?.selection ?? [])
      .map((id) => nodes.find((node) => node.id === id))
      .flatMap((node) => {
        const bounds = node?.bounds
        if (!bounds) return []
        return [
          {
            id: node.id,
            x: (bounds.x - originX) * camera.zoom,
            y: (bounds.y - originY) * camera.zoom,
            width: Math.max(1, bounds.w * camera.zoom),
            height: Math.max(1, bounds.h * camera.zoom),
          },
        ]
      })
  })

  return (
    <div class="canvas-root" data-phase={controller.phase().type}>
      <div class="canvas-stage">
        <LeftPanel controller={controller} />
        <div class="canvas-viewport">
          <canvas
            ref={(element) => controller.attachCanvas(element)}
            class="canvas-surface"
            aria-label={language.t("canvas.title")}
          />
          <svg class="canvas-overlay" aria-hidden="true">
            <For each={selectionBoxes()}>
              {(box) => (
                <rect
                  x={box.x}
                  y={box.y}
                  width={box.width}
                  height={box.height}
                  fill="none"
                  stroke="var(--v2-text-text-accent)"
                  stroke-width="1"
                />
              )}
            </For>
          </svg>
          <TopToolbar controller={controller} />
          <BottomToolbar controller={controller} />
          <Show when={booting()}>
            <div class="canvas-veil" role="status">
              <Loader />
              <span>{language.t("canvas.loading")}</span>
            </div>
          </Show>
          <Show when={failed()}>
            {(state) => (
              <div class="canvas-veil canvas-veil-error" role="alert">
                <p class="canvas-error-title">{language.t("canvas.failed.title")}</p>
                <p class="canvas-error-message">{state().message}</p>
                <button type="button" class="canvas-retry" onClick={() => controller.retry()}>
                  {language.t("canvas.retry")}
                </button>
              </div>
            )}
          </Show>
          <Show when={ui.showShortcuts}>
            <div class="canvas-veil" role="dialog" aria-label={language.t("canvas.shortcuts.title")}>
              <div class="canvas-shortcuts">
                <p class="canvas-shortcuts-title">{language.t("canvas.shortcuts.title")}</p>
                <p>{language.t("canvas.shortcuts.move")}</p>
                <p>{language.t("canvas.shortcuts.edit")}</p>
                <p>{language.t("canvas.shortcuts.view")}</p>
                <p>{language.t("canvas.shortcuts.nudge")}</p>
              </div>
            </div>
          </Show>
          <Show when={ui.notice}>
            {(notice) => (
              <div class="canvas-notice" role="status" data-kind={notice().kind}>
                {notice().message}
              </div>
            )}
          </Show>
        </div>
        <RightPanel controller={controller} />
      </div>
    </div>
  )
}
