import { createEffect, createMemo, createSignal, For, Show, type JSX } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { useLanguage } from "@/runtime/i18n/language"
import { CanvasAiPanel } from "./ai-panel"
import type { CanvasController, ImageScaleMode, NodeInfo, RightTab } from "./controller"
import type { LayerNode } from "./engine"

function PanelIconButton(props: { label: string; onClick: () => void; children: JSX.Element }) {
  return (
    <button type="button" class="canvas-panel-icon" aria-label={props.label} title={props.label} onClick={props.onClick}>
      {props.children}
    </button>
  )
}

export function LeftPanel(props: { controller: CanvasController }) {
  const controller = props.controller
  const ui = controller.ui
  const language = useLanguage()

  const byId = createMemo(() => new Map((ui.layers?.nodes ?? []).map((node) => [node.id, node])))
  const roots = createMemo(() => {
    const map = byId()
    const tree = ui.layers
    if (!tree) return []
    const page = map.get(tree.page)
    if (!page) return []
    return page.children.map((id) => map.get(id)).filter((node): node is LayerNode => !!node)
  })

  const [query, setQuery] = createSignal("")
  const filtered = createMemo(() => {
    const needle = query().trim().toLowerCase()
    if (!needle) return null
    return (ui.layers?.nodes ?? [])
      .filter((node) => node.type !== "page" && node.name.toLowerCase().includes(needle))
      .map((node) => ({ ...node, children: [] }))
  })
  const selection = createMemo(() => ui.status?.selection ?? [])

  const deleteDocument = (id: string, name: string) => {
    if (!window.confirm(language.t("canvas.document.deleteConfirm", { name }))) return
    void controller.removeDocument(id)
  }

  const renameDocument = (id: string, name: string) => {
    const next = window.prompt(language.t("canvas.document.rename"), name)
    if (next) void controller.renameDocument(id, next)
  }

  return (
    <aside class="canvas-side canvas-side-left">
      <section class="canvas-panel-section">
        <header class="canvas-panel-header">
          <span class="canvas-panel-title">{language.t("canvas.documents")}</span>
          <div class="canvas-panel-actions">
            <PanelIconButton label={language.t("canvas.document.new")} onClick={() => void controller.newDocument()}>
              <Icon name="plus" />
            </PanelIconButton>
            <PanelIconButton label={language.t("canvas.document.import")} onClick={() => void controller.importDocument()}>
              <Icon name="folder-plus" />
            </PanelIconButton>
            <PanelIconButton label={language.t("canvas.document.export")} onClick={() => controller.exportDocument()}>
              <Icon name="download" />
            </PanelIconButton>
          </div>
        </header>
        <div class="canvas-list canvas-doc-list" data-scrollable>
          <For each={ui.documents}>
            {(doc) => (
              <div class="canvas-row" data-active={doc.id === ui.activeId ? "true" : undefined}>
                <button
                  type="button"
                  class="canvas-row-main"
                  aria-current={doc.id === ui.activeId ? "true" : undefined}
                  onClick={() => void controller.openStoredDocument(doc.id)}
                >
                  <Icon name="file-document" size="small" class="shrink-0" />
                  <span class="truncate">{doc.name}</span>
                </button>
                <button
                  type="button"
                  class="canvas-row-action"
                  aria-label={language.t("canvas.document.rename")}
                  title={language.t("canvas.document.rename")}
                  onClick={() => renameDocument(doc.id, doc.name)}
                >
                  <Icon name="edit" size="small" />
                </button>
                <button
                  type="button"
                  class="canvas-row-action"
                  aria-label={language.t("canvas.document.delete")}
                  title={language.t("canvas.document.delete")}
                  onClick={() => deleteDocument(doc.id, doc.name)}
                >
                  <Icon name="outline-trash" size="small" />
                </button>
              </div>
            )}
          </For>
        </div>
      </section>

      <section class="canvas-panel-section">
        <header class="canvas-panel-header">
          <span class="canvas-panel-title">{language.t("canvas.pages")}</span>
          <div class="canvas-panel-actions">
            <PanelIconButton label={language.t("canvas.page.add")} onClick={() => controller.addPage()}>
              <Icon name="plus" />
            </PanelIconButton>
          </div>
        </header>
        <div class="canvas-list canvas-page-list" data-scrollable>
          <For each={ui.pages}>
            {(page) => (
              <div class="canvas-row" data-active={page.current ? "true" : undefined}>
                <button
                  type="button"
                  class="canvas-row-main"
                  aria-current={page.current ? "true" : undefined}
                  onClick={() => controller.selectPage(page.id)}
                >
                  <Icon name="outline-browser-annotate" size="small" class="shrink-0" />
                  <span class="truncate">{page.name}</span>
                </button>
              </div>
            )}
          </For>
        </div>
      </section>

      <section class="canvas-panel-section">
        <header class="canvas-panel-header">
          <span class="canvas-panel-title">{language.t("canvas.components")}</span>
          <div class="canvas-panel-actions">
            <PanelIconButton label={language.t("canvas.component.create")} onClick={() => controller.createComponent()}>
              <Icon name="grid-plus" />
            </PanelIconButton>
          </div>
        </header>
        <div class="canvas-list canvas-component-list" data-scrollable>
          <Show when={ui.components.length > 0} fallback={<p class="canvas-empty-note">{language.t("canvas.components.empty")}</p>}>
            <For each={ui.components}>
              {(component) => (
                <div class="canvas-row">
                  <button
                    type="button"
                    class="canvas-row-main"
                    title={language.t("canvas.component.place")}
                    onClick={() => controller.placeComponent(component)}
                  >
                    <Icon name="outline-copy" size="small" class="shrink-0" />
                    <span class="truncate">{component.name}</span>
                  </button>
                  <span class="canvas-row-meta">{component.instances ?? 0}</span>
                </div>
              )}
            </For>
          </Show>
        </div>
      </section>

      <section class="canvas-panel-section canvas-panel-grow">
        <header class="canvas-panel-header">
          <span class="canvas-panel-title">{language.t("canvas.layers")}</span>
          <div class="canvas-panel-actions">
            <PanelIconButton label={language.t("canvas.layers.expandAll")} onClick={() => controller.setAllCollapsed(false)}>
              <Icon name="outline-chevron-down" size="small" />
            </PanelIconButton>
            <PanelIconButton label={language.t("canvas.layers.collapseAll")} onClick={() => controller.setAllCollapsed(true)}>
              <Icon name="outline-chevron-right" size="small" />
            </PanelIconButton>
          </div>
        </header>
        <input
          class="canvas-input canvas-layer-search"
          type="search"
          value={query()}
          placeholder={language.t("canvas.layers.search")}
          aria-label={language.t("canvas.layers.search")}
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
        <Show when={selection().length > 0}>
          <div class="canvas-layer-bulk">
            <PanelIconButton label={language.t("canvas.layers.bulkHide")} onClick={() => controller.setSelectionVisible(false)}>
              <Icon name="outline-eye-slash" size="small" />
            </PanelIconButton>
            <PanelIconButton label={language.t("canvas.layers.bulkShow")} onClick={() => controller.setSelectionVisible(true)}>
              <Icon name="outline-eye" size="small" />
            </PanelIconButton>
            <PanelIconButton label={language.t("canvas.layers.bulkLock")} onClick={() => controller.setSelectionLocked(true)}>
              <Icon name="lock" size="small" />
            </PanelIconButton>
            <PanelIconButton label={language.t("canvas.layers.bulkUnlock")} onClick={() => controller.setSelectionLocked(false)}>
              <Icon name="lock" size="small" class="opacity-50" />
            </PanelIconButton>
          </div>
        </Show>
        <div class="canvas-list canvas-layer-list" data-scrollable>
          <Show when={filtered()}>
            {(items) => (
              <Show when={items().length > 0} fallback={<p class="canvas-empty-note">{language.t("canvas.layers.noMatch")}</p>}>
                <For each={items()}>
                  {(node) => <LayerBranch node={node} depth={0} byId={byId()} controller={controller} />}
                </For>
              </Show>
            )}
          </Show>
          <Show when={!filtered()}>
            <Show when={roots().length > 0} fallback={<p class="canvas-empty-note">{language.t("canvas.layers.empty")}</p>}>
              <For each={roots()}>
                {(node) => <LayerBranch node={node} depth={0} byId={byId()} controller={controller} />}
              </For>
            </Show>
          </Show>
        </div>
      </section>
    </aside>
  )
}

function layerIcon(type: string) {
  if (type === "text") return "outline-text"
  if (type === "image") return "outline-photo"
  if (type === "component") return "grid-plus"
  if (type === "instance") return "outline-copy"
  return "box"
}

const IMAGE_MODES: { id: ImageScaleMode; key: string }[] = [
  { id: "fill", key: "canvas.image.mode.fill" },
  { id: "fit", key: "canvas.image.mode.fit" },
  { id: "crop", key: "canvas.image.mode.crop" },
  { id: "tile", key: "canvas.image.mode.tile" },
]

function imageFills(info: NodeInfo) {
  return (info.fills ?? []).flatMap((paint, index) =>
    paint && typeof paint === "object" && (paint as Record<string, unknown>).type === "image"
      ? [{ index, paint: paint as Record<string, unknown> }]
      : [],
  )
}

function LayerBranch(props: { node: LayerNode; depth: number; byId: Map<number, LayerNode>; controller: CanvasController }) {
  const ui = props.controller.ui
  const language = useLanguage()
  const hasChildren = () => props.node.children.length > 0
  const collapsed = () => ui.collapsed[props.node.id] === true
  const selected = () => ui.status?.selection.includes(props.node.id) === true
  const children = () => props.node.children.map((id) => props.byId.get(id)).filter((node): node is LayerNode => !!node)

  return (
    <>
      <div class="canvas-row canvas-layer-row" data-selected={selected() ? "true" : undefined} data-hidden={!props.node.visible ? "true" : undefined}>
        <button
          type="button"
          class="canvas-layer-caret"
          aria-label={language.t("canvas.layers.toggle")}
          aria-expanded={hasChildren() && !collapsed()}
          onClick={() => props.controller.toggleCollapsed(props.node.id)}
        >
          <Show when={hasChildren()}>
            <Icon name={collapsed() ? "outline-chevron-right" : "outline-chevron-down"} size="small" />
          </Show>
        </button>
        <button
          type="button"
          class="canvas-row-main canvas-layer-main"
          style={{ "padding-left": `${Math.min(props.depth, 8) * 10}px` }}
          onClick={(event) => props.controller.selectNode(props.node.id, event.metaKey || event.ctrlKey)}
        >
          <Icon name={layerIcon(props.node.type)} size="small" class="shrink-0" />
          <span class="truncate">{props.node.name}</span>
        </button>
        <button
          type="button"
          class="canvas-row-action"
          aria-label={language.t(props.node.visible ? "canvas.layers.hide" : "canvas.layers.show")}
          title={language.t(props.node.visible ? "canvas.layers.hide" : "canvas.layers.show")}
          onClick={() => props.controller.toggleVisible(props.node.id)}
        >
          <Icon name={props.node.visible ? "outline-eye" : "outline-eye-slash"} size="small" />
        </button>
      </div>
      <Show when={hasChildren() && !collapsed()}>
        <For each={children()}>
          {(child) => <LayerBranch node={child} depth={props.depth + 1} byId={props.byId} controller={props.controller} />}
        </For>
      </Show>
    </>
  )
}

const RIGHT_TABS: { id: RightTab; key: string }[] = [
  { id: "design", key: "canvas.tab.design" },
  { id: "prototype", key: "canvas.tab.prototype" },
  { id: "inspect", key: "canvas.tab.inspect" },
  { id: "ai", key: "canvas.tab.ai" },
]

export function RightPanel(props: { controller: CanvasController }) {
  const controller = props.controller
  const ui = controller.ui
  const language = useLanguage()
  const selectedId = () => ui.status?.selection[0]
  const [node, setNode] = createSignal<NodeInfo | undefined>(undefined)

  createEffect(() => {
    const id = selectedId()
    // Re-read the layer whenever the tree refreshes so drags and property edits show up here.
    void ui.revision
    if (id === undefined) {
      setNode(undefined)
      return
    }
    setNode(controller.inspectNode(id))
  })

  const layer = createMemo(() => ui.layers?.nodes.find((item) => item.id === selectedId()))

  return (
    <aside class="canvas-side canvas-side-right" data-tab={ui.rightTab}>
      <div class="canvas-right-tabs" role="tablist" aria-label={language.t("canvas.title")}>
        <For each={RIGHT_TABS}>
          {(tab) => (
            <button
              type="button"
              role="tab"
              class="canvas-right-tab"
              aria-selected={ui.rightTab === tab.id}
              data-active={ui.rightTab === tab.id ? "true" : undefined}
              onClick={() => controller.setRightTab(tab.id)}
            >
              {language.t(tab.key)}
            </button>
          )}
        </For>
      </div>
      <div class="canvas-right-body" data-scrollable data-ai={ui.rightTab === "ai" ? "true" : undefined}>
        <Show when={ui.rightTab === "design"}>
          <Show
            when={node()}
            keyed
            fallback={<p class="canvas-empty-note">{language.t("canvas.design.empty")}</p>}
          >
            {(info) => (
              <div class="canvas-props">
                <label class="canvas-field canvas-field-wide">
                  <span class="canvas-field-label">{language.t("canvas.design.name")}</span>
                  <input
                    class="canvas-input"
                    type="text"
                    value={info.name ?? ""}
                    onChange={(event) => controller.setNodeProps(info.id, { name: event.currentTarget.value })}
                  />
                </label>
                <Show when={info.type?.toLowerCase() === "text"}>
                  <label class="canvas-field canvas-field-wide canvas-field-multiline">
                    <span class="canvas-field-label">{language.t("canvas.design.content")}</span>
                    <textarea
                      class="canvas-input canvas-textarea"
                      rows="3"
                      placeholder={language.t("canvas.design.contentPlaceholder")}
                      value={info.characters ?? ""}
                      onChange={(event) => controller.setNodeText(info.id, event.currentTarget.value)}
                    />
                  </label>
                </Show>
                <div class="canvas-prop-static">
                  <span>{language.t("canvas.design.type")}</span>
                  <span class="text-v2-text-text-base">{info.type ?? ""}</span>
                </div>
                <Show when={imageFills(info)[0]}>
                  {(fill) => (
                    <div class="canvas-prop-group">
                      <span class="canvas-field-label">{language.t("canvas.image.mode")}</span>
                      <div class="canvas-fill-modes">
                        <For each={IMAGE_MODES}>
                          {(mode) => (
                            <button
                              type="button"
                              class="canvas-fill-mode"
                              data-active={fill().paint.scale_mode === mode.id ? "true" : undefined}
                              onClick={() => controller.setImageFillMode(info.id, fill().index, mode.id)}
                            >
                              {language.t(mode.key)}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </Show>
                <Show when={layer()?.type?.toLowerCase() === "instance"}>
                  <button type="button" class="canvas-panel-button" onClick={() => controller.detachSelection()}>
                    {language.t("canvas.component.detach")}
                  </button>
                </Show>
                <div class="canvas-prop-group">
                  <span class="canvas-field-label">{language.t("canvas.design.position")}</span>
                  <div class="canvas-field-grid">
                    <NumberField
                      label={language.t("canvas.design.x")}
                      value={info.x}
                      onCommit={(value) => controller.setNodeProps(info.id, { x: value })}
                    />
                    <NumberField
                      label={language.t("canvas.design.y")}
                      value={info.y}
                      onCommit={(value) => controller.setNodeProps(info.id, { y: value })}
                    />
                  </div>
                </div>
                <div class="canvas-prop-group">
                  <span class="canvas-field-label">{language.t("canvas.design.size")}</span>
                  <div class="canvas-field-grid">
                    <NumberField
                      label={language.t("canvas.design.width")}
                      value={info.width}
                      onCommit={(value) => controller.setNodeProps(info.id, { width: value })}
                    />
                    <NumberField
                      label={language.t("canvas.design.height")}
                      value={info.height}
                      onCommit={(value) => controller.setNodeProps(info.id, { height: value })}
                    />
                  </div>
                </div>
              </div>
            )}
          </Show>
        </Show>

        <Show when={ui.rightTab === "prototype"}>
          <Show
            when={node()}
            keyed
            fallback={<p class="canvas-empty-note">{language.t("canvas.prototype.empty")}</p>}
          >
            {(info) => (
              <Show
                when={Array.isArray(info.interactions) && info.interactions.length > 0}
                fallback={<p class="canvas-empty-note">{language.t("canvas.prototype.none")}</p>}
              >
                <div class="canvas-props">
                  <div class="canvas-prop-static">
                    <span>{language.t("canvas.inspect.layer")}</span>
                    <span class="text-v2-text-text-base">{info.name ?? ""}</span>
                  </div>
                  <div class="canvas-prop-static">
                    <span>{language.t("canvas.prototype.links")}</span>
                    <span class="text-v2-text-text-base">{(info.interactions ?? []).length}</span>
                  </div>
                </div>
              </Show>
            )}
          </Show>
        </Show>

        <Show when={ui.rightTab === "inspect"}>
          <Show when={node()} keyed fallback={<p class="canvas-empty-note">{language.t("canvas.inspect.empty")}</p>}>
            {(info) => (
              <div class="canvas-props">
                <div class="canvas-prop-static">
                  <span>{language.t("canvas.inspect.layer")}</span>
                  <span class="text-v2-text-text-base">{info.name ?? ""}</span>
                </div>
                <div class="canvas-prop-static">
                  <span>{language.t("canvas.design.type")}</span>
                  <span class="text-v2-text-text-base">{info.type ?? ""}</span>
                </div>
                <div class="canvas-prop-static">
                  <span>{language.t("canvas.inspect.position")}</span>
                  <span class="text-v2-text-text-base">
                    {formatNumber(info.x)}, {formatNumber(info.y)}
                  </span>
                </div>
                <div class="canvas-prop-static">
                  <span>{language.t("canvas.inspect.size")}</span>
                  <span class="text-v2-text-text-base">
                    {formatNumber(info.width)} × {formatNumber(info.height)}
                  </span>
                </div>
                <div class="canvas-prop-static">
                  <span>{language.t("canvas.inspect.bounds")}</span>
                  <span class="text-v2-text-text-base">
                    {layer()?.bounds
                      ? `${formatNumber(layer()?.bounds?.x)}, ${formatNumber(layer()?.bounds?.y)} — ${formatNumber(layer()?.bounds?.w)} × ${formatNumber(layer()?.bounds?.h)}`
                      : ""}
                  </span>
                </div>
                <div class="canvas-prop-static">
                  <span>{language.t("canvas.inspect.visible")}</span>
                  <span class="text-v2-text-text-base">
                    {language.t(layer()?.visible === false ? "canvas.inspect.no" : "canvas.inspect.yes")}
                  </span>
                </div>
                <div class="canvas-prop-static">
                  <span>{language.t("canvas.inspect.locked")}</span>
                  <span class="text-v2-text-text-base">
                    {language.t(layer()?.locked ? "canvas.inspect.yes" : "canvas.inspect.no")}
                  </span>
                </div>
              </div>
            )}
          </Show>
        </Show>

        <Show when={ui.rightTab === "ai"}>
          <CanvasAiPanel />
        </Show>
      </div>
    </aside>
  )
}

function formatNumber(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) return "—"
  return String(Math.round(value * 100) / 100)
}

function NumberField(props: { label: string; value: number | undefined; onCommit: (value: number) => void }) {
  const text = () => (props.value === undefined || !Number.isFinite(props.value) ? "" : formatNumber(props.value))
  return (
    <label class="canvas-field">
      <span class="canvas-field-label">{props.label}</span>
      <input
        class="canvas-input"
        type="number"
        step="1"
        value={text()}
        onChange={(event) => {
          const parsed = Number(event.currentTarget.value)
          if (Number.isFinite(parsed)) props.onCommit(parsed)
        }}
      />
    </label>
  )
}
