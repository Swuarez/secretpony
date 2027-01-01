export * as CanvasNormalize from "./normalize.js"

import type { Json } from "./rpc.js"

const GRADIENT_KINDS: Record<string, string> = {
  LINEAR_GRADIENT: "linear",
  GRADIENT_LINEAR: "linear",
  LINEARGRADIENT: "linear",
  RADIAL_GRADIENT: "radial",
  GRADIENT_RADIAL: "radial",
  RADIALGRADIENT: "radial",
  ANGULAR_GRADIENT: "angular",
  GRADIENT_ANGULAR: "angular",
  ANGULARGRADIENT: "angular",
  DIAMOND_GRADIENT: "diamond",
  GRADIENT_DIAMOND: "diamond",
  DIAMONDGRADIENT: "diamond",
}

/**
 * Models reach for Figma's paint vocabulary (`{ type: "SOLID", color: { r, g, b, a } }`, `GRADIENT_LINEAR`,
 * `gradientStops`, 0-255 channels). The engine only deserializes lowercase camelCase tags with its own
 * gradient shape, so translate the common spellings before the command crosses the wire.
 */
export function params(value: Json): Json {
  return walk(value) as Json
}

function walk(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(walk)
  if (!value || typeof value !== "object") return value
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) result[key] = walk(item)
  if (isRecord(result.color)) result.color = color(result.color)
  return paint(result)
}

function color(value: Record<string, unknown>) {
  const channels = ["r", "g", "b", "a"].map((key) => (typeof value[key] === "number" ? (value[key] as number) : undefined))
  if (channels.slice(0, 3).some((channel) => channel === undefined)) return value
  if (!channels.some((channel) => channel !== undefined && channel > 1 && channel <= 255)) return value
  const next: Record<string, unknown> = { ...value }
  for (const key of ["r", "g", "b", "a"]) {
    const channel = next[key]
    if (typeof channel === "number" && channel > 1 && channel <= 255) next[key] = channel / 255
  }
  return next
}

function paint(record: Record<string, unknown>) {
  const type = typeof record.type === "string" ? record.type : undefined
  if (!type) return record
  const upper = type.toUpperCase()
  if (upper === "SOLID") return { ...record, type: "solid" }
  if (upper === "IMAGE" || upper === "PATTERN") return { ...record, type: upper.toLowerCase() }
  const kind = GRADIENT_KINDS[upper]
  if (!kind) return record
  const next: Record<string, unknown> = { ...record, type: "gradient", kind }
  if (next.stops === undefined && next.gradientStops !== undefined) {
    next.stops = next.gradientStops
    delete next.gradientStops
  }
  if (Array.isArray(next.stops)) {
    const stops = next.stops
    next.stops = stops.map((stop, index) => {
      if (!isRecord(stop) || stop.position !== undefined) return stop
      return { ...stop, position: stops.length > 1 ? index / (stops.length - 1) : 0 }
    })
  }
  return next
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}
