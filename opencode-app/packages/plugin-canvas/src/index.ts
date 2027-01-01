import { Plugin } from "@opencode/plugin/effect"
import { Effect } from "effect"
import { CanvasConnection } from "./connection.js"
import { CanvasTools } from "./tools.js"

export default Plugin.define({
  id: "opencode.canvas",
  effect: (ctx) =>
    Effect.gen(function* () {
      const connection = yield* CanvasConnection.make(ctx)
      yield* CanvasTools.register(ctx, connection)
    }),
})
