import { Show } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerConnection } from "@/runtime/server/registry"
import { useCanvas } from "./provider"

export function CanvasComposerControl(props: {
  serverKey: ServerConnection.Key
  directory: string
  sessionID?: string
}) {
  const canvas = useCanvas()
  const language = useLanguage()
  const enabled = () => (props.directory ? canvas.enabled(props.serverKey, props.directory) : false)

  const toggle = (event: MouseEvent) => {
    event.preventDefault()
    if (!props.directory) return
    const next = !enabled()
    canvas.setProjectEnabled(props.serverKey, props.directory, next)
    if (next && props.sessionID) {
      void canvas.activateSession({
        serverKey: props.serverKey,
        directory: props.directory,
        sessionID: props.sessionID,
      })
    }
  }

  return (
    <button
      type="button"
      data-action="composer-canvas"
      data-control-type="toggle"
      aria-pressed={enabled()}
      aria-label={language.t("canvas.composer.label")}
      title={language.t(enabled() ? "canvas.composer.on" : "canvas.composer.off")}
      disabled={!props.directory}
      class="flex h-7 max-w-[160px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[13px] leading-none transition-colors disabled:opacity-40"
      classList={{
        "bg-v2-background-bg-layer-03 text-v2-text-text-base": enabled(),
        "text-v2-text-text-faint hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base": !enabled(),
      }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={toggle}
    >
      <Icon name="outline-browser-annotate" size="small" class="shrink-0" />
      <span class="truncate">{language.t("canvas.composer.label")}</span>
      <Show when={enabled()}>
        <span class="size-1.5 shrink-0 rounded-full bg-v2-text-text-accent" aria-hidden="true" />
      </Show>
    </button>
  )
}
