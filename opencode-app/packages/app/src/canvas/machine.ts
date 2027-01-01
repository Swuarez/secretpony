export type CanvasPhase =
  | { type: "booting" }
  | { type: "ready" }
  | { type: "failed"; message: string }

export type CanvasEvent =
  | { type: "loaded" }
  | { type: "failed"; message: string }
  | { type: "retry" }

export const CANVAS_BOOTING: CanvasPhase = { type: "booting" }

export function transitionCanvas(state: CanvasPhase, event: CanvasEvent): CanvasPhase {
  switch (event.type) {
    case "loaded":
      return state.type === "booting" ? { type: "ready" } : state
    case "failed":
      if (state.type === "failed" && state.message === event.message) return state
      return { type: "failed", message: event.message }
    case "retry":
      return state.type === "failed" ? CANVAS_BOOTING : state
  }
}
