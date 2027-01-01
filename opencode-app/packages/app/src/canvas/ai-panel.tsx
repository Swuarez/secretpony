import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { useLanguage } from "@/runtime/i18n/language"
import { errorText } from "./engine"
import { useCanvas } from "./provider"

function toolStatusKey(status: string | undefined) {
  if (status === "streaming" || status === "running" || status === "completed" || status === "error") {
    return `canvas.ai.tool.${status}`
  }
  return "canvas.ai.tool.running"
}

export function CanvasAiPanel() {
  const canvas = useCanvas()
  const language = useLanguage()
  const [draft, setDraft] = createSignal("")
  const [sending, setSending] = createSignal(false)
  const [failure, setFailure] = createSignal<string | undefined>(undefined)
  let list: HTMLDivElement | undefined

  const project = canvas.project
  const target = canvas.target
  const enabled = () => {
    const current = project()
    return current ? canvas.enabled(current.serverKey, current.directory) : false
  }
  const active = () => {
    const current = target()
    const selected = project()
    if (!current || !selected) return false
    return current.serverKey === selected.serverKey && current.directory === selected.directory
  }
  const statusKey = () => {
    const current = target()
    if (!current || !active()) return "canvas.ai.status.idle"
    if (current.phase === "attached") return "canvas.ai.status.attached"
    if (current.phase === "attaching") return "canvas.ai.status.attaching"
    const code = current.error
    if (code === "replaced" || code === "unavailable" || code === "closed" || code === "failed") {
      return `canvas.ai.status.${code}`
    }
    return "canvas.ai.status.error"
  }
  const visibleMessages = createMemo(() => (active() ? canvas.messages() : []))

  createEffect(() => {
    const items = visibleMessages()
    const last = items.at(-1)
    if (!list) return
    void `${items.length}:${last?.id ?? ""}:${last?.text?.length ?? 0}:${last?.status ?? ""}`
    queueMicrotask(() => {
      if (list) list.scrollTop = list.scrollHeight
    })
  })

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()
    const text = draft().trim()
    const current = project()
    if (!text || !current || sending()) return
    setDraft("")
    setSending(true)
    setFailure(undefined)
    try {
      await canvas.sendPrompt({ serverKey: current.serverKey, directory: current.directory, text })
    } catch (error) {
      setFailure(`${language.t("canvas.ai.sendFailed")} ${errorText(error)}`)
    } finally {
      setSending(false)
    }
  }

  return (
    <section class="canvas-ai" aria-label={language.t("canvas.tab.ai")}>
      <div class="canvas-ai-header">
        <label class="canvas-ai-project">
          <span class="canvas-field-label">{language.t("canvas.ai.project")}</span>
          <select
            class="canvas-input canvas-ai-select"
            value={project()?.key ?? ""}
            disabled={canvas.projects().length === 0}
            onChange={(event) => canvas.selectProject(event.currentTarget.value)}
          >
            <Show when={canvas.projects().length === 0}>
              <option value="">{language.t("canvas.ai.noProjects")}</option>
            </Show>
            <For each={canvas.projects()}>
              {(item) => (
                <option value={item.key}>
                  {item.name} — {item.server}
                </option>
              )}
            </For>
          </select>
        </label>

        <div class="canvas-ai-controls">
          <button
            type="button"
            class="canvas-ai-toggle"
            aria-pressed={enabled()}
            data-active={enabled() ? "true" : undefined}
            disabled={!project()}
            onClick={() => {
              const current = project()
              if (!current) return
              canvas.setProjectEnabled(current.serverKey, current.directory, !enabled())
            }}
          >
            <span class="canvas-ai-dot" aria-hidden="true" />
            <span>{language.t(enabled() ? "canvas.ai.toggle.on" : "canvas.ai.toggle.off")}</span>
          </button>
          <span
            class="canvas-ai-status"
            data-phase={active() ? target()?.phase : "idle"}
            data-error={target()?.error}
          >
            {language.t(statusKey())}
          </span>
          <Show when={active()}>
            <button
              type="button"
              class="canvas-ai-action"
              onClick={() => {
                setFailure(language.t("canvas.ai.stopped"))
                canvas.deactivateSession()
              }}
            >
              <Icon name="outline-xmark" size="small" />
              <span>{language.t("canvas.ai.stop")}</span>
            </button>
            <button
              type="button"
              class="canvas-ai-action"
              onClick={() => {
                setFailure(undefined)
                canvas.deactivateSession()
              }}
            >
              <Icon name="plus" size="small" />
              <span>{language.t("canvas.ai.newChat")}</span>
            </button>
          </Show>
        </div>
      </div>

      <div ref={list} class="canvas-ai-messages" data-scrollable>
        <Show
          when={visibleMessages().length > 0}
          fallback={<p class="canvas-empty-note canvas-ai-empty">{language.t("canvas.ai.empty")}</p>}
        >
          <For each={visibleMessages()}>
            {(item) => (
              <div class="canvas-ai-message" data-role={item.role} data-kind={item.kind}>
                <Show
                  when={item.kind === "text"}
                  fallback={
                    <div class="canvas-ai-tool" data-status={item.status}>
                      <span class="canvas-ai-tool-dot" aria-hidden="true" />
                      <span class="truncate">
                        {language.t("canvas.ai.tool", {
                          name: item.tool ?? "",
                          status: language.t(toolStatusKey(item.status)),
                        })}
                        <Show when={item.detail}>{(detail) => <span class="canvas-ai-tool-detail"> · {detail()}</span>}</Show>
                      </span>
                    </div>
                  }
                >
                  <span class="canvas-ai-role">
                    {language.t(item.role === "user" ? "canvas.ai.you" : "canvas.ai.assistant")}
                  </span>
                  <p class="canvas-ai-text">{item.text}</p>
                </Show>
              </div>
            )}
          </For>
        </Show>
      </div>

      <Show when={failure()}>
        {(message) => (
          <p class="canvas-ai-error" role="alert">
            {message()}
          </p>
        )}
      </Show>

      <form class="canvas-ai-composer" onSubmit={submit}>
        <textarea
          class="canvas-ai-input"
          rows="3"
          value={draft()}
          placeholder={language.t("canvas.ai.placeholder")}
          aria-label={language.t("canvas.ai.placeholder")}
          disabled={!project() || sending()}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.isComposing) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }}
        />
        <div class="canvas-ai-composer-row">
          <span class="canvas-ai-hint">{language.t("canvas.ai.hint")}</span>
          <button
            type="submit"
            class="canvas-ai-send"
            disabled={!project() || sending() || draft().trim().length === 0}
          >
            {sending() ? language.t("canvas.ai.sending") : language.t("canvas.ai.send")}
          </button>
        </div>
      </form>
    </section>
  )
}
