import { afterEach, describe, expect, it } from "bun:test"
import type { StorageDomain } from "@opencode/plugin/effect/storage"
import type { Session } from "@opencode/schema/session"
import { Effect, Exit, Schema } from "effect"
import { CanvasHeadless } from "../src/headless.js"
import { Canvas } from "../src/rpc.js"

// 96x96 PNG used as the image fill fixture.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAABzUlEQVR4AeycQQrCQBAEF1+g6J/0o5LPCXmCnnNx0E2nNqGEPciw024VffV0PZ/fHo7BqflBCSgAxd+aAhQAE4DjbYACYAJwvA1QAEwAjrcBCgAIDBRpA2AZClAATACOtwEKgAnA8TZAATABOD7egNc8tz2ftJ+4gPQD9r5fAbDBDQXALx00XgGwGAUoACYAx9sABcAE4HgboACYABxvAxSwJHC7XFryLNP4bzYg7KBar4CKUHiugDDgar0CKkLhuQLCgKv1CqgIhecKCAOu1iugIhSeKyAMuFqvgIpQeK6AMOBq/XAC7o9H6z5fdlRAtp4PJ2BrAHSeAmADClAATACOtwEKgAnA8TZAATABON4GKAAmAMev2AD4JTuNVwAsTgEKgAnA8TZAATABON4GKAAmAMfbAAXABOB4G9ApoPe6AnoJdt5XQCfA3uvDCXhOU0ueXmBr3x9OwNoPHH2fAmBDClAATACOtwEKgAnA8TZAAX8QONAVGwDLVIACYAJwfLwByf/+2WJ32k9cQPoBe9+vANigAhQAE4DjbYACYAJw/A8NgH/pQeMVAItVgAJgAnC8DVAATACOtwEKgAnA8TZAATABON4GFALS4w8AAAD//x7wkLQAAAAGSURBVAMAKj5LkLSa6SQAAAAASUVORK5CYII="

const SID = "ses_canvas_headless" as Session.ID

function memoryStorage(initial?: Record<string, unknown>) {
  const values = new Map<string, unknown>(Object.entries(initial ?? {}))
  const storage: StorageDomain = {
    get: (key) => Effect.sync(() => values.get(key) as never),
    set: (key, value) =>
      Effect.sync(() => {
        values.set(key, structuredClone(value))
      }),
    remove: (key) =>
      Effect.sync(() => {
        values.delete(key)
      }),
    scan: () => Effect.sync(() => ({ entries: [] })),
  }
  return { storage, values }
}

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function setup(initial?: Record<string, unknown>) {
  const { storage, values } = memoryStorage(initial)
  const headless = await Effect.runPromise(CanvasHeadless.make({ storage }))
  cleanups.push(() => Effect.runPromise(headless.disposeAll))
  return {
    values,
    run: (action: Canvas.Action, sessionID: Session.ID = SID) => Effect.runPromise(headless.execute(sessionID, action)),
    exit: (action: Canvas.Action, sessionID: Session.ID = SID) => Effect.runPromiseExit(headless.execute(sessionID, action)),
    release: (forget: boolean, sessionID: Session.ID = SID) => Effect.runPromise(headless.release(sessionID, forget)),
  }
}

async function createRect(run: Awaited<ReturnType<typeof setup>>["run"], params: Record<string, unknown> = {}) {
  const result = (await run({
    type: "exec",
    command: "node.create",
    params: { type: "rectangle", x: 0, y: 0, width: 120, height: 80, ...params },
  })) as { id: number }
  return result.id
}

describe("canvas headless engine", () => {
  it("returns a snapshot the shared Canvas schema accepts", async () => {
    const { run } = await setup()
    const snapshot = await run({ type: "snapshot" })
    const parsed = Schema.decodeUnknownSync(Canvas.Snapshot)(snapshot)
    expect(parsed.documentId).toBe(`headless:${SID}`)
    expect(parsed.layerCount).toBe(1)
    expect(parsed.pages).toHaveLength(1)
    expect(parsed.status.document).toBe("Untitled")
    expect(parsed.status.dirty).toBe(false)
  })

  it("places a new image layer when no target layer is selected", async () => {
    const { run } = await setup()
    const placed = (await run({
      type: "exec",
      command: "image.place",
      params: { data: PNG, x: 10, y: 20, width: 80, height: 80, mode: "fit", name: "Logo" },
    })) as { id: number }
    const node = (await run({ type: "exec", command: "node.get", params: { id: placed.id, depth: 0 } })) as {
      name: string
      fills: { type?: string; scale_mode?: string }[]
    }
    expect(node.name).toBe("Logo")
    expect(node.fills.some((fill) => fill.type === "image" && fill.scale_mode === "fit")).toBe(true)
  })

  it("keeps separate documents for separate sessions", async () => {
    const { run, values } = await setup()
    const other = "ses_canvas_other" as Session.ID
    await createRect(run, { name: "OnlyMine" })
    const snapshot = (await run({ type: "snapshot" }, other)) as { layerCount: number }
    expect(snapshot.layerCount).toBe(1)
    expect(values.has(`canvas.headless.${other}`)).toBe(true)
    const layers = (await run({ type: "layers" }, other)) as { nodes: { name: string }[] }
    expect(layers.nodes.some((node) => node.name === "OnlyMine")).toBe(false)
  })

  it("places an image fill, switches scale mode, and keeps it across reload", async () => {
    const first = await setup()
    const id = await createRect(first.run, { width: 200, height: 100 })
    const placed = (await first.run({
      type: "exec",
      command: "image.place",
      params: { data: PNG, target: id, mode: "fill" },
    })) as { id: number; image: string }
    expect(placed.id).toBe(id)

    const info = (await first.run({ type: "exec", command: "node.get", params: { id, depth: 0 } })) as {
      fills: { type?: string; image?: string; scale_mode?: string }[]
    }
    const index = info.fills.findIndex((fill) => fill.type === "image")
    expect(index).toBeGreaterThanOrEqual(0)
    expect(info.fills[index]!.scale_mode).toBe("fill")

    const paint = { ...info.fills[index]!, type: "image", scale_mode: "fit" }
    await first.run({ type: "exec", command: "fill.set", params: { ids: [id], index, paint } })

    const after = (await first.run({ type: "exec", command: "node.get", params: { id, depth: 0 } })) as typeof info
    expect(after.fills[index]!.scale_mode).toBe("fit")

    await first.release(false)
    const second = await setup(Object.fromEntries(first.values))
    const reopened = (await second.run({ type: "exec", command: "node.get", params: { id, depth: 0 } })) as typeof info
    expect(reopened.fills[index]!.scale_mode).toBe("fit")
  })

  it("creates and lists components, places instances, and detaches them", async () => {
    const { run } = await setup()
    const id = await createRect(run, { name: "Box" })
    const created = (await run({ type: "exec", command: "component.create", params: { ids: [id] } })) as { id: number }
    const listComponents = async () =>
      (await run({ type: "exec", command: "component.list", params: {} })) as {
        id: number
        name: string
        instances: number
      }[]

    let list = await listComponents()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: created.id, name: "Box", instances: 0 })

    const instance = (await run({
      type: "exec",
      command: "instance.create",
      params: { component: created.id, x: 300, y: 40 },
    })) as { id: number }
    list = await listComponents()
    expect(list[0]!.instances).toBe(1)

    const instanceNode = (await run({ type: "exec", command: "node.get", params: { id: instance.id, depth: 0 } })) as {
      type: string
    }
    expect(instanceNode.type.toUpperCase()).toBe("INSTANCE")

    await run({ type: "exec", command: "component.detach", params: { ids: [instance.id] } })
    list = await listComponents()
    expect(list[0]!.instances).toBe(0)
    const detached = (await run({ type: "exec", command: "node.get", params: { id: instance.id, depth: 0 } })) as {
      type: string
    }
    expect(detached.type.toUpperCase()).toBe("FRAME")
  })

  it("fails invalid commands with canvas.error and stays usable", async () => {
    const { run, exit } = await setup()
    const id = await createRect(run)
    const failed = await exit({
      type: "exec",
      command: "fill.set",
      params: { ids: [id], index: 0, paint: "not-a-paint" },
    })
    expect(Exit.isFailure(failed)).toBe(true)
    expect(Exit.isFailure(failed) ? String(failed.cause) : "").toContain("[canvas.error]")

    const info = (await run({ type: "exec", command: "node.get", params: { id, depth: 0 } })) as { id: number }
    expect(info.id).toBe(id)
    const layers = (await run({ type: "layers" })) as { nodes: { id: number }[] }
    expect(layers.nodes.map((node) => node.id)).toContain(id)
  })

  it("sessions callers serialize concurrent commands and persist all of them", async () => {
    const first = await setup()
    const created = await Promise.all(
      ["Alpha", "Beta", "Gamma"].map((name) =>
        first.run({
          type: "exec",
          command: "node.create",
          params: { type: "rectangle", x: 0, y: 0, width: 40, height: 40, name },
        }),
      ),
    )
    expect(created).toHaveLength(3)

    await first.release(false)
    const second = await setup(Object.fromEntries(first.values))
    const layers = (await second.run({ type: "layers" })) as { nodes: { name: string; type: string }[] }
    expect(
      layers.nodes
        .filter((node) => node.type !== "page")
        .map((node) => node.name)
        .sort(),
    ).toEqual(["Alpha", "Beta", "Gamma"])
  })

  it("forget removes the stored document", async () => {
    const { run, values, release } = await setup()
    await createRect(run)
    expect(values.has(`canvas.headless.${SID}`)).toBe(true)
    await release(true)
    expect(values.has(`canvas.headless.${SID}`)).toBe(false)
    const snapshot = (await run({ type: "snapshot" })) as { layerCount: number }
    expect(snapshot.layerCount).toBe(1)
  })

  it("reports a damaged stored document as canvas.error instead of crashing", async () => {
    const { exit } = await setup({
      [`canvas.headless.${SID}`]: { name: "Broken", data: "bm90LWEtZmlnY3JhZnQtZmlsZQ==" },
    })
    const failed = await exit({ type: "snapshot" })
    expect(Exit.isFailure(failed)).toBe(true)
    expect(Exit.isFailure(failed) ? String(failed.cause) : "").toContain("[canvas.error]")
  })
})
