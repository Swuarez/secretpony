export * as CanvasConnection from "./connection.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import type { RpcRegistration } from "@opencode/plugin/effect/rpc"
import type { Permission } from "@opencode/schema/permission"
import type { Session } from "@opencode/schema/session"
import { Tool } from "@opencode/schema/tool"
import { Cause, Deferred, Duration, Effect, Exit, Option, Semaphore, Stream } from "effect"
import { CanvasHeadless } from "./headless.js"
import { Canvas } from "./rpc.js"
import { CanvasSkill } from "./skill.js"

/** How long one permission sync (`session.get` and, when needed, `session.update`) may take. */
export const PERMISSION_SYNC_TIMEOUT_MS = 10_000

/** How long a dispatched canvas action may run before it times out and is cancelled on the client. */
export const REQUEST_TIMEOUT_MS = 30_000

/** The canvas tools and their skill, which an attachment allows together. */
export const ACCESS = [
  { action: "canvas", resource: "*" },
  { action: "skill", resource: CanvasSkill.id },
] as const

export type AttachmentOutcome = "closed" | "replaced"

type Attachment = {
  readonly attempt: number
  readonly connectionID: string
  readonly closed: Deferred.Deferred<AttachmentOutcome, "unavailable">
  readonly pending: Map<string, Deferred.Deferred<Canvas.Json, Tool.Error>>
}

export type Connection = Effect.Success<ReturnType<typeof make>>

export const make = Effect.fn("CanvasConnection.make")(function* (
  ctx: Pick<Context, "agent" | "rpc" | "session" | "location" | "event" | "storage">,
) {
  // Appended after config, so every agent hides the canvas until an attachment allows it.
  yield* ctx.agent.transform((editor) =>
    editor
      .list()
      .forEach((agent) =>
        agent.permissions.push(...ACCESS.map((rule) => ({ ...rule, effect: "deny" as const }))),
      ),
  )
  const state: {
    disposed: boolean
    nextAttempt: number
    sessions: Map<Session.ID, Attachment>
  } = { disposed: false, nextAttempt: 1, sessions: new Map() }
  const locks = new Map<Session.ID, Semaphore.Semaphore>()
  const headless = yield* CanvasHeadless.make(ctx)

  const lockFor = (sessionID: Session.ID) => {
    let lock = locks.get(sessionID)
    if (!lock) {
      lock = Semaphore.makeUnsafe(1)
      locks.set(sessionID, lock)
    }
    return lock
  }

  const syncPermissions = (sessionID: Session.ID, allow: boolean) =>
    Effect.gen(function* () {
      const session = yield* ctx.session.get({ sessionID })
      const permissions = reconcileCanvasPermissions(session.permissions, allow)
      if (permissions) yield* ctx.session.update({ sessionID, permissions })
    }).pipe(
      Effect.timeoutOption(Duration.millis(PERMISSION_SYNC_TIMEOUT_MS)),
      Effect.flatMap((done) =>
        Option.isSome(done) ? Effect.void : Effect.fail(new Error("Canvas permission sync timed out.")),
      ),
    )

  const grantPermissions = (sessionID: Session.ID) => syncPermissions(sessionID, true)

  const revokePermissions = (sessionID: Session.ID) =>
    syncPermissions(sessionID, false).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Canvas permission revoke failed", cause)),
    )

  const failPending = (attachment: Attachment, error: Tool.Error) =>
    Effect.forEach(
      Array.from(attachment.pending.values()),
      (result) => Deferred.done(result, Exit.fail(error)).pipe(Effect.asVoid),
      { discard: true },
    )

  const rpc: RpcRegistration<typeof Canvas.Definition> = yield* ctx.rpc
    .register(Canvas.Definition, {
      attach: (input, call) =>
        Effect.gen(function* () {
          const session = yield* ctx.session
            .get({ sessionID: input.sessionID })
            .pipe(Effect.mapError(() => call.error("unavailable", "Session not found.", {})))
          if (session.location.directory !== ctx.location.directory)
            return yield* Effect.fail(call.error("unavailable", "Session belongs to another location.", {}))
          return yield* Effect.acquireUseRelease(
            lockFor(input.sessionID).withPermit(
              Effect.gen(function* () {
                if (state.disposed)
                  return yield* Effect.fail(call.error("unavailable", "Canvas is unavailable.", {}))
                const previous = state.sessions.get(input.sessionID)
                if (previous) {
                  state.sessions.delete(input.sessionID)
                  yield* failPending(previous, replacedError())
                  yield* Deferred.done(previous.closed, Exit.succeed("replaced"))
                }
                const attachment: Attachment = {
                  attempt: state.nextAttempt++,
                  connectionID: input.connectionID,
                  closed: Deferred.makeUnsafe<AttachmentOutcome, "unavailable">(),
                  pending: new Map(),
                }
                state.sessions.set(input.sessionID, attachment)
                const granted = yield* grantPermissions(input.sessionID).pipe(
                  Effect.as(true),
                  Effect.catchCause(() => Effect.succeed(false)),
                )
                if (!granted) {
                  state.sessions.delete(input.sessionID)
                  yield* Deferred.done(attachment.closed, Exit.fail("unavailable"))
                  return yield* Effect.fail(call.error("unavailable", "Canvas permissions could not be granted.", {}))
                }
                if (state.sessions.get(input.sessionID) === attachment) {
                  yield* rpc.events
                    .emit("control", {
                      type: "attached",
                      connectionID: attachment.connectionID,
                      version: 1,
                    })
                    .pipe(
                      Effect.catchCause((cause) =>
                        Effect.logWarning("Canvas attached control failed to emit", cause),
                      ),
                    )
                }
                return attachment
              }),
            ),
            (attachment) =>
              Deferred.await(attachment.closed).pipe(
                Effect.mapError(() => call.error("unavailable", "Canvas permissions could not be granted.", {})),
              ),
            (attachment) =>
              lockFor(input.sessionID).withPermit(
                Effect.suspend(() => {
                  if (state.sessions.get(input.sessionID) !== attachment) return Effect.void
                  state.sessions.delete(input.sessionID)
                  return failPending(attachment, disconnectedError()).pipe(
                    Effect.andThen(Deferred.done(attachment.closed, Exit.succeed("closed")).pipe(Effect.asVoid)),
                    Effect.andThen(state.disposed ? Effect.void : revokePermissions(input.sessionID)),
                  )
                }),
              ),
          )
        }),
      detach: (input, call) =>
        lockFor(input.sessionID).withPermit(
          Effect.suspend(() => {
            if (state.disposed) return Effect.fail(call.error("unavailable", "Canvas is unavailable.", {}))
            const attachment = state.sessions.get(input.sessionID)
            if (!attachment || attachment.connectionID !== input.connectionID) return Effect.void
            state.sessions.delete(input.sessionID)
            return failPending(attachment, detachedError()).pipe(
              Effect.andThen(Deferred.done(attachment.closed, Exit.succeed("closed")).pipe(Effect.asVoid)),
              Effect.andThen(revokePermissions(input.sessionID)),
            )
          }),
        ),
      result: (input, call) =>
        Effect.suspend(() => {
          if (state.disposed) return Effect.fail(call.error("unavailable", "Canvas is unavailable.", {}))
          const attachment = state.sessions.get(input.sessionID)
          if (!attachment || attachment.connectionID !== input.connectionID)
            return Effect.fail(call.error("unavailable", "Canvas is unavailable.", {}))
          const pending = attachment.pending.get(input.requestID)
          if (!pending) return Effect.void
          attachment.pending.delete(input.requestID)
          if (input.ok) {
            const value = (input.result ?? null) as Canvas.Json
            return Effect.sync(() => {
              Deferred.doneUnsafe(pending, Exit.succeed(value))
            })
          }
          return Effect.sync(() => {
            Deferred.doneUnsafe(
              pending,
              Exit.fail(new Tool.Error({ message: `[canvas.error] ${input.error ?? "Canvas action failed."}` })),
            )
          })
        }),
    })
    .pipe(Effect.orDie)

  const closeFromEvent = (sessionID: Session.ID, revoke: boolean) =>
    lockFor(sessionID).withPermit(
      Effect.suspend(() => {
        const attachment = state.sessions.get(sessionID)
        if (!attachment) return Effect.void
        state.sessions.delete(sessionID)
        return failPending(attachment, disconnectedError()).pipe(
          Effect.andThen(Deferred.done(attachment.closed, Exit.succeed("closed")).pipe(Effect.asVoid)),
          Effect.andThen(revoke && !state.disposed ? revokePermissions(sessionID) : Effect.void),
        )
      }),
    )

  yield* ctx.event.subscribe({ types: ["session.deleted", "session.moved"] }).pipe(
    Stream.runForEach((event) =>
      closeFromEvent(event.data.sessionID, event.type !== "session.deleted").pipe(
        Effect.andThen(headless.release(event.data.sessionID, event.type === "session.deleted")),
      ),
    ),
    Effect.forkScoped({ startImmediately: true }),
  )

  // Registered last among the setup effects, so it runs first: attachments close and revokes drain while
  // the RPC registration is still open.
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      yield* headless.disposeAll
      if (state.disposed) return
      state.disposed = true
      for (const [sessionID, attachment] of Array.from(state.sessions.entries())) {
        yield* lockFor(sessionID).withPermit(
          Effect.suspend(() => {
            if (state.sessions.get(sessionID) !== attachment) return Effect.void
            state.sessions.delete(sessionID)
            return failPending(attachment, disconnectedError()).pipe(
              Effect.andThen(Deferred.done(attachment.closed, Exit.succeed("closed")).pipe(Effect.asVoid)),
              Effect.andThen(revokePermissions(sessionID)),
            )
          }),
        )
      }
    }),
  )

  const request = Effect.fn("CanvasConnection.request")(function* (sessionID: Session.ID, action: Canvas.Action) {
    if (state.disposed) return yield* Effect.fail(disconnectedError())
    const attachment = state.sessions.get(sessionID)
    if (!attachment) return yield* headless.execute(sessionID, action)
    const requestID = crypto.randomUUID()
    const result = yield* Deferred.make<Canvas.Json, Tool.Error>()
    attachment.pending.set(requestID, result)
    const cancel = rpc.events
      .emit("control", { type: "cancel", connectionID: attachment.connectionID, requestID })
      .pipe(Effect.catchCause((cause) => Effect.logWarning("Canvas cancel emit failed", cause)))
    return yield* Effect.uninterruptibleMask((restore) =>
      rpc.events
        .emit("control", {
          type: "command",
          connectionID: attachment.connectionID,
          requestID,
          action,
        })
        .pipe(
          Effect.catchCause((cause) => {
            attachment.pending.delete(requestID)
            return Effect.fail(
              new Tool.Error({
                message:
                  "Could not dispatch canvas action. Check the desktop connection and retry canvas.status({}).",
                error: Cause.squash(cause),
              }),
            )
          }),
          Effect.andThen(
            restore(
              Deferred.await(result).pipe(
                Effect.timeoutOrElse({
                  duration: Duration.millis(REQUEST_TIMEOUT_MS),
                  orElse: () => {
                    attachment.pending.delete(requestID)
                    return cancel.pipe(Effect.andThen(Effect.fail(timedOut(action))))
                  },
                }),
              ),
            ),
          ),
          Effect.onInterrupt(() =>
            Effect.suspend(() => {
              if (!attachment.pending.delete(requestID)) return Effect.void
              return cancel
            }),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              attachment.pending.delete(requestID)
            }),
          ),
        ),
    )
  })

  return { request }
})

/**
 * The session's permissions with exactly one set of canvas allows (`allow`) or none, every other rule kept in order.
 * Undefined when they already are, so a replace writes nothing.
 */
export function reconcileCanvasPermissions(
  current: readonly Permission.Rule[] | undefined,
  allow: boolean,
): Permission.Rule[] | undefined {
  const rules = current ?? []
  const kept = rules.filter(
    (rule) =>
      rule.effect !== "allow" ||
      !ACCESS.some((access) => access.action === rule.action && access.resource === rule.resource),
  )
  const next = allow ? [...kept, ...ACCESS.map((rule) => ({ ...rule, effect: "allow" as const }))] : kept
  const unchanged =
    next.length === rules.length &&
    next.every(
      (rule, index) =>
        rule.action === rules[index]?.action &&
        rule.resource === rules[index]?.resource &&
        rule.effect === rules[index]?.effect,
    )
  return unchanged ? undefined : next
}

function disconnectedError() {
  return new Tool.Error({
    message:
      "[canvas.disconnected] No canvas is attached to this session. Enable Canvas for this project in the chat composer or the Canvas AI panel, then retry.",
  })
}

function replacedError() {
  return new Tool.Error({
    message:
      "[canvas.disconnected] The canvas attachment was replaced before this action ran; no action ran. Retry on the current attachment.",
  })
}

function detachedError() {
  return new Tool.Error({
    message:
      "[canvas.disconnected] Canvas detached before this action finished; the action may have run. Call canvas.status({}) or canvas.layers({}) before repeating it.",
  })
}

function timedOut(action: Canvas.Action) {
  const name = action.type === "exec" ? action.command : action.type
  return new Tool.Error({
    message: `[canvas.timeout] Canvas ${name} did not finish within ${REQUEST_TIMEOUT_MS / 1000} seconds; its outcome is unknown. Call canvas.status({}) or canvas.layers({}) before repeating a change.`,
  })
}
