import { For, type JSX } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { useLanguage } from "@/runtime/i18n/language"
import type { CanvasController } from "./controller"

type ToolDef = { id: string; key: string; icon: JSX.Element }

function Glyph(props: { children: JSX.Element }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.25"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  )
}

const TOOLS: ToolDef[] = [
  {
    id: "move",
    key: "canvas.tool.move",
    icon: (
      <Glyph>
        <path d="M3.5 2.5 L12.2 8.4 L8.4 9.2 L10.3 13.4 L8.9 14 L7 9.8 L4.6 12 Z" />
      </Glyph>
    ),
  },
  {
    id: "hand",
    key: "canvas.tool.hand",
    icon: (
      <Glyph>
        <path d="M5.5 8V3.2a1 1 0 0 1 2 0V7V2.4a1 1 0 0 1 2 0V7.2V3.4a1 1 0 0 1 2 0v5.1c0 2.6-1.4 4.8-4 4.8-2.1 0-3.1-1-4.3-3.1L3 8.3c-.5-.9.6-1.8 1.3-1.1L5.5 8.6" />
      </Glyph>
    ),
  },
  {
    id: "frame",
    key: "canvas.tool.frame",
    icon: (
      <Glyph>
        <path d="M4.5 2v12M11.5 2v12M2 4.5h12M2 11.5h12" />
      </Glyph>
    ),
  },
  {
    id: "rectangle",
    key: "canvas.tool.rectangle",
    icon: (
      <Glyph>
        <rect x="2.5" y="3.5" width="11" height="9" rx="1" />
      </Glyph>
    ),
  },
  {
    id: "ellipse",
    key: "canvas.tool.ellipse",
    icon: (
      <Glyph>
        <ellipse cx="8" cy="8" rx="5.5" ry="4.5" />
      </Glyph>
    ),
  },
  {
    id: "line",
    key: "canvas.tool.line",
    icon: (
      <Glyph>
        <path d="M3 13 L13 3" />
      </Glyph>
    ),
  },
  {
    id: "arrow",
    key: "canvas.tool.arrow",
    icon: (
      <Glyph>
        <path d="M3 13 L13 3M13 3H8.5M13 3V7.5" />
      </Glyph>
    ),
  },
  {
    id: "text",
    key: "canvas.tool.text",
    icon: (
      <Glyph>
        <path d="M3.5 4.2V3h9v1.2M8 3v10M6 13h4" />
      </Glyph>
    ),
  },
  {
    id: "pen",
    key: "canvas.tool.pen",
    icon: (
      <Glyph>
        <path d="M2.5 13.5 L3.6 9.8 L10.9 2.5 L13.5 5.1 L6.2 12.4 Z M9.5 3.9 L12.1 6.5" />
      </Glyph>
    ),
  },
]

function BarButton(props: {
  label: string
  disabled?: boolean
  active?: boolean
  onClick: () => void
  children: JSX.Element
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      aria-pressed={props.active === undefined ? undefined : props.active}
      title={props.label}
      disabled={props.disabled}
      data-active={props.active ? "true" : undefined}
      onClick={props.onClick}
      class="canvas-bar-button"
    >
      {props.children}
    </button>
  )
}

export function TopToolbar(props: { controller: CanvasController }) {
  const ui = props.controller.ui
  const language = useLanguage()
  const tool = () => ui.status?.tool ?? "move"
  const selection = () => ui.status?.selection ?? []

  return (
    <div class="canvas-floating canvas-top-toolbar" role="toolbar" aria-label={language.t("canvas.title")}>
      <For each={TOOLS}>
        {(item) => (
          <BarButton
            label={language.t(item.key)}
            active={tool() === item.id}
            onClick={() => props.controller.run(`tool.${item.id}`)}
          >
            {item.icon}
          </BarButton>
        )}
      </For>
      <span class="canvas-bar-sep" />
      <BarButton label={language.t("canvas.undo")} disabled={!ui.status?.undo} onClick={() => props.controller.run("edit.undo")}>
        <Icon name="outline-undo" />
      </BarButton>
      <BarButton label={language.t("canvas.redo")} disabled={!ui.status?.redo} onClick={() => props.controller.run("edit.redo")}>
        <Icon name="outline-undo" class="rotate-180" />
      </BarButton>
      <span class="canvas-bar-sep" />
      <BarButton
        label={language.t("canvas.duplicate")}
        disabled={selection().length === 0}
        onClick={() => props.controller.duplicateSelection()}
      >
        <Icon name="outline-copy" />
      </BarButton>
      <BarButton
        label={language.t("canvas.delete")}
        disabled={selection().length === 0}
        onClick={() => props.controller.deleteSelection()}
      >
        <Icon name="outline-trash" />
      </BarButton>
      <span class="canvas-bar-sep" />
      <BarButton label={language.t("canvas.image.place")} onClick={() => props.controller.pickImage()}>
        <Icon name="outline-photo" />
      </BarButton>
      <BarButton
        label={language.t("canvas.component.create")}
        disabled={selection().length === 0}
        onClick={() => props.controller.createComponent()}
      >
        <Icon name="grid-plus" />
      </BarButton>
      <span class="canvas-bar-sep" />
      <BarButton label={language.t("canvas.document.exportPng")} onClick={() => props.controller.exportPNG()}>
        <Icon name="outline-square-arrow" />
      </BarButton>
    </div>
  )
}

export function BottomToolbar(props: { controller: CanvasController }) {
  const ui = props.controller.ui
  const language = useLanguage()
  const zoomLabel = () => `${Math.round(ui.camera.zoom * 100)}%`
  const saveLabel = () => {
    if (ui.status?.dirty || ui.saveState === "saving") return language.t("canvas.saving")
    if (!ui.savedAt || !ui.savedBytes) return language.t("canvas.saved")
    const size = ui.savedBytes >= 1024 ? `${(ui.savedBytes / 1024).toFixed(1)} KB` : `${ui.savedBytes} B`
    const time = new Date(ui.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    return language.t("canvas.savedDetail", { size, time })
  }

  return (
    <div class="canvas-floating canvas-bottom-toolbar" role="toolbar" aria-label={language.t("canvas.title")}>
      <BarButton label={language.t("canvas.zoom.out")} onClick={() => props.controller.run("view.zoomOut")}>
        <Icon name="outline-magnifier-minus" />
      </BarButton>
      <button
        type="button"
        class="canvas-zoom-value"
        aria-label={language.t("canvas.zoom.reset")}
        title={language.t("canvas.zoom.reset")}
        onClick={() => props.controller.run("view.zoom100")}
      >
        {zoomLabel()}
      </button>
      <BarButton label={language.t("canvas.zoom.in")} onClick={() => props.controller.run("view.zoomIn")}>
        <Icon name="outline-magnifier-plus" />
      </BarButton>
      <span class="canvas-bar-sep" />
      <BarButton label={language.t("canvas.zoom.fit")} onClick={() => props.controller.run("view.zoomFit")}>
        <Icon name="outline-expand" />
      </BarButton>
      <BarButton
        label={language.t("canvas.zoom.selection")}
        disabled={(ui.status?.selection ?? []).length === 0}
        onClick={() => props.controller.run("view.zoomSelection")}
      >
        <Icon name="window-cursor" />
      </BarButton>
      <span class="canvas-bar-sep" />
      <span class="canvas-save-label" data-state={ui.saveState}>
        {saveLabel()}
      </span>
    </div>
  )
}
