#!/usr/bin/env bun
// Isolated launcher and doctor for the OpenCode Dev Canvas verification surface.
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"

type State = {
  runId: string
  startedAt: number
  repoRoot: string
  root: string
  backendPort: number
  appPort: number
  password: string
  backendPid: number
  appPid: number
  appUrl: string
  backendUrl: string
  artifactsDir: string
  logs: { backend: string; app: string }
}

const scriptDir = import.meta.dir
const repoRoot = path.resolve(scriptDir, "../../../../../..")
const artifactsDir = path.resolve(scriptDir, "../artifacts")
const stateDir = process.env.CANVAS_VERIFY_STATE ?? path.join(os.tmpdir(), "opencode-canvas-verify")
const statePath = path.join(stateDir, "state.json")
const backendPort = Number(process.env.CANVAS_VERIFY_BACKEND_PORT ?? 4106)
const appPort = Number(process.env.CANVAS_VERIFY_APP_PORT ?? 4445)

const command = process.argv[2] ?? "doctor"

function readState(): State | undefined {
  if (!fs.existsSync(statePath)) return undefined
  return JSON.parse(fs.readFileSync(statePath, "utf8")) as State
}

function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function auth(p: string) {
  return `Basic ${Buffer.from(`opencode:${p}`).toString("base64")}`
}

function tail(file: string, lines = 25) {
  if (!fs.existsSync(file)) return ""
  const content = fs.readFileSync(file, "utf8").trimEnd().split(/\r?\n/)
  return content.slice(-lines).join("\n")
}

function portFree(port: number) {
  return new Promise<boolean>((resolve) => {
    const server = net.createServer()
    server.once("error", () => resolve(false))
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)))
  })
}

async function reachable(url: string, headers?: Record<string, string>) {
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(5000) })
    return { ok: response.ok, status: response.status, text: await response.text() }
  } catch (error) {
    return { ok: false, status: 0, text: String(error) }
  }
}

async function waitFor(check: () => Promise<boolean>, timeoutMs: number, onTick?: () => void) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return true
    onTick?.()
    await Bun.sleep(250)
  }
  return false
}

function launch(args: string[], cwd: string, env: Record<string, string | undefined>, log: string) {
  const fd = fs.openSync(log, "a")
  const child = spawn(args[0]!, args.slice(1), {
    cwd,
    env,
    detached: true,
    stdio: ["ignore", fd, fd],
    windowsHide: true,
  })
  child.unref()
  fs.closeSync(fd)
  if (!child.pid) throw new Error(`failed to spawn ${args.join(" ")}`)
  return child.pid
}

function killTree(pid: number) {
  if (!alive(pid)) return
  if (process.platform === "win32") {
    Bun.spawnSync(["taskkill", "/PID", String(pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" })
    return
  }
  try {
    process.kill(-pid, "SIGTERM")
  } catch {
    process.kill(pid, "SIGTERM")
  }
}

async function start() {
  const existing = readState()
  if (existing && (alive(existing.backendPid) || alive(existing.appPid))) {
    console.error(`already running (${statePath}); run stop first`)
    process.exit(1)
  }
  for (const [name, port] of [
    ["backend", backendPort],
    ["app", appPort],
  ] as const) {
    if (!(await portFree(port))) {
      console.error(`${name} port ${port} is already in use; set CANVAS_VERIFY_${name.toUpperCase()}_PORT`)
      process.exit(1)
    }
  }

  const runId = `canvas-${Date.now()}`
  const root = path.join(stateDir, "run")
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(path.join(root, "logs"), { recursive: true })
  fs.mkdirSync(path.join(root, "data"), { recursive: true })
  fs.mkdirSync(artifactsDir, { recursive: true })
  const logs = { backend: path.join(root, "logs", "backend.log"), app: path.join(root, "logs", "app.log") }
  const password = randomBytes(18).toString("base64url")

  const backendPid = launch(
    ["bun", "run", "--cwd", "packages/cli", "src/index.ts", "serve", "--port", String(backendPort)],
    repoRoot,
    {
      ...process.env,
      XDG_DATA_HOME: path.join(root, "data"),
      XDG_CONFIG_HOME: path.join(root, "config"),
      XDG_STATE_HOME: path.join(root, "state"),
      XDG_CACHE_HOME: path.join(root, "cache"),
      OPENCODE_PASSWORD: password,
      OPENCODE_DISABLE_MODELS_FETCH: "1",
    },
    logs.backend,
  )
  const backendReady = await waitFor(
    async () => {
      if (!alive(backendPid)) return false
      const response = await reachable(`http://127.0.0.1:${backendPort}/api/info`, { authorization: auth(password) })
      return response.ok && response.text.includes('"version"')
    },
    30000,
  )
  if (!backendReady) {
    killTree(backendPid)
    console.error(`backend did not become ready on ${backendPort}\n${tail(logs.backend)}`)
    process.exit(1)
  }

  const appPid = launch(
    ["bun", "run", "--cwd", "packages/app", "dev", "--", "--port", String(appPort), "--strictPort"],
    repoRoot,
    {
      ...process.env,
      NODE_ENV: "development",
      VITE_OPENCODE_SERVER_HOST: "127.0.0.1",
      VITE_OPENCODE_SERVER_PORT: String(backendPort),
    },
    logs.app,
  )
  const appReady = await waitFor(
    async () => {
      if (!alive(appPid)) return false
      const response = await reachable(`http://127.0.0.1:${appPort}/canvas`)
      return response.ok && response.text.includes('id="root"')
    },
    60000,
  )
  if (!appReady) {
    killTree(backendPid)
    killTree(appPid)
    console.error(`app did not become ready on ${appPort}\n${tail(logs.app)}`)
    process.exit(1)
  }

  const state: State = {
    runId,
    startedAt: Date.now(),
    repoRoot,
    root,
    backendPort,
    appPort,
    password,
    backendPid,
    appPid,
    backendUrl: `http://127.0.0.1:${backendPort}`,
    appUrl: `http://127.0.0.1:${appPort}/canvas?auth_token=${encodeURIComponent(Buffer.from(`opencode:${password}`).toString("base64"))}`,
    artifactsDir,
    logs,
  }
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2))
  console.log(JSON.stringify({ status: "ready", ...state, password: "[redacted]" }, null, 2))
  console.log(`app url: ${state.appUrl}`)
}

async function doctor() {
  const state = readState()
  if (!state) {
    console.error(`no verification instance state at ${statePath}; run start`)
    process.exit(1)
  }
  const checks: { name: string; ok: boolean; detail: string }[] = []
  const backendAlive = alive(state.backendPid)
  checks.push({ name: "backend process", ok: backendAlive, detail: `pid ${state.backendPid}` })
  const appAlive = alive(state.appPid)
  checks.push({ name: "app process", ok: appAlive, detail: `pid ${state.appPid}` })
  const backend = await reachable(`${state.backendUrl}/api/info`, { authorization: auth(state.password) })
  const backendInfo = backend.ok ? (JSON.parse(backend.text) as { pid?: number; urls?: string[] }) : undefined
  checks.push({
    name: "backend api",
    ok: backend.ok && backendInfo?.urls?.includes(state.backendUrl) === true,
    detail: backend.ok ? `pid ${backendInfo?.pid} ${backendInfo?.urls?.join(",")}` : `status ${backend.status}`,
  })
  const app = await reachable(state.appUrl)
  checks.push({
    name: "app canvas route",
    ok: app.ok && app.text.includes('id="root"'),
    detail: `status ${app.status}`,
  })
  for (const check of checks) console.log(`${check.ok ? "ok" : "FAIL"} ${check.name}: ${check.detail}`)
  if (checks.some((check) => !check.ok)) process.exit(1)
  console.log(`healthy: ${state.appUrl}`)
}

function url() {
  const state = readState()
  if (!state) {
    console.error(`no verification instance state at ${statePath}; run start`)
    process.exit(1)
  }
  console.log(state.appUrl)
}

function stop() {
  const state = readState()
  if (!state) {
    console.log("nothing to stop")
    return
  }
  killTree(state.appPid)
  killTree(state.backendPid)
  fs.rmSync(statePath, { force: true })
  fs.rmSync(state.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  console.log(`stopped ${state.runId}; artifacts kept in ${state.artifactsDir}`)
}

if (command === "start") await start()
else if (command === "doctor") await doctor()
else if (command === "url") url()
else if (command === "stop") stop()
else {
  console.error(`usage: bun ${path.relative(process.cwd(), import.meta.filename)} <start|doctor|url|stop>`)
  process.exit(1)
}
