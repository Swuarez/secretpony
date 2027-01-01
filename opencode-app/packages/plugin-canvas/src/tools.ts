export * as CanvasTools from "./tools.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { Tool } from "@opencode/schema/tool"
import { Effect, Schema } from "effect"
import type { CanvasConnection } from "./connection.js"
import { CanvasNormalize } from "./normalize.js"
import { Canvas } from "./rpc.js"
import { CanvasSkill } from "./skill.js"

export const register = Effect.fn("CanvasTools.register")(function* (
  ctx: Pick<Context, "tool" | "skill">,
  connection: CanvasConnection.Connection,
) {
  const execute = Effect.fn("CanvasTools.execute")(function* (
    operation: Canvas.Operation,
    input: unknown,
    tool: Tool.Context,
  ) {
    const built = operation.build(input)
    const action =
      built.type === "exec" && built.params !== undefined
        ? { ...built, params: CanvasNormalize.params(built.params) }
        : built
    const value = yield* connection.request(tool.sessionID, action)
    const output = yield* Schema.decodeUnknownEffect(operation.output)(value).pipe(
      Effect.mapError(
        (error) =>
          new Tool.Error({
            message: `Canvas returned an invalid result for canvas.${operation.name}. Check that the desktop app and server plugin use compatible versions. Do not retry the same action to repair a protocol error; it may already have run.`,
            error,
          }),
      ),
    )
    return { output, content: JSON.stringify(output) }
  })

  yield* ctx.skill.transform((editor) => editor.add(CanvasSkill.info))
  yield* ctx.tool
    .transform((editor) => {
      editor.namespace({
        name: "canvas",
        description:
          "Canvas design editor tools. Operate on the user's open Canvas document live: read layers, create and edit shapes, frames and text, manage pages and run allowed engine commands.",
      })
      editor.add({
        name: "export",
        description:
          "Export a design-to-code spec of the open Canvas document: status, pages and the full layer tree with bounds. Use it to generate code (components, HTML/CSS) matching the approved canvas layout.",
        input: Schema.Struct({}),
        output: Schema.Json,
        options: {
          namespace: "canvas",
          permission: "canvas",
          codemode: true,
        },
        execute: (_input, tool) =>
          Effect.gen(function* () {
            const snapshot = yield* connection.request(tool.sessionID, { type: "snapshot" })
            const layers = yield* connection.request(tool.sessionID, { type: "layers" })
            const output = { spec: "canvas-export-v1", snapshot, layers }
            return { output, content: JSON.stringify(output) }
          }),
      })
      for (const operation of Canvas.Operations) {
        editor.add({
          name: operation.name,
          description: operation.description,
          input: operation.input,
          output: operation.output,
          options: {
            namespace: "canvas",
            permission: "canvas",
            codemode: true,
          },
          execute: (input, tool) => execute(operation, input, tool),
        })
      }
    })
    .pipe(Effect.orDie)
})
