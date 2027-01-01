// The Canvas AI panel owns a session that is not a route or a tab. Session retention would evict its
// transcript between sends, so the panel publishes the active session id here and the server runtime
// adds it to the retention keep list.
let pinned: string | undefined
const listeners = new Set<(sessionID: string | undefined) => void>()

export function pinCanvasSession(sessionID: string | undefined) {
  if (pinned === sessionID) return
  pinned = sessionID
  for (const listener of listeners) listener(sessionID)
}

export function onCanvasSessionPinned(listener: (sessionID: string | undefined) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
