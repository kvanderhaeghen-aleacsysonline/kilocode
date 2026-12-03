import * as fs from "node:fs"
import * as http from "node:http"
import * as os from "node:os"
import * as path from "node:path"
import * as vscode from "vscode"
import { exec, spawn } from "../../../util/process"
import { logger } from "./core/logger"

export interface ModelConfig {
  llamaServer: string
  model: string
  ctx: number
  port?: number
}

const DEFAULT_PORT = 18080

export function configPath(): string {
  return path.join(process.env.LOCALAPPDATA ?? os.homedir(), "vs-next", "config.json")
}

/** Returns undefined when the file is missing or invalid. */
export function readConfig(file: string = configPath()): ModelConfig | undefined {
  try {
    const c = JSON.parse(fs.readFileSync(file, "utf8"))
    if (typeof c?.llamaServer !== "string" || typeof c?.model !== "string" || typeof c?.ctx !== "number") return undefined
    return { llamaServer: c.llamaServer, model: c.model, ctx: c.ctx, port: typeof c.port === "number" ? c.port : undefined }
  } catch {
    return undefined
  }
}

// MUST match install.ps1 step "Download and start model" ($srvArgs) in vs-next/install.ps1.
export function serverArgs(cfg: ModelConfig): string[] {
  return [
    "-hf", cfg.model,
    "--host", "127.0.0.1",
    "--port", String(cfg.port ?? DEFAULT_PORT),
    "-ngl", "99",
    "-c", String(cfg.ctx),
    "--cache-reuse", "256",
  ]
}

/** HTTP status of /health, or 0 when unreachable. */
function health(port: number): Promise<number> {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/health", timeout: 2000 }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on("timeout", () => req.destroy())
    req.on("error", () => resolve(0))
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let inflight: Promise<boolean> | undefined

export function ensureModelServer(): Promise<boolean> {
  inflight ??= start().finally(() => (inflight = undefined))
  return inflight
}

async function start(): Promise<boolean> {
  const cfg = readConfig()
  const port = cfg?.port ?? DEFAULT_PORT
  // Shared across VS Code windows: if it already answers, reuse it.
  if ((await health(port)) === 200) return true
  if (!cfg || !fs.existsSync(cfg.llamaServer)) {
    void vscode.window.showWarningMessage(
      "VS Next: local model not installed. Run the VS Next setup (VS-Next-Setup-<version>.exe).",
    )
    return false
  }
  const child = spawn(cfg.llamaServer, serverArgs(cfg), { detached: true, windowsHide: true, stdio: "ignore" })
  child.on("error", (e) => logger.error("llama-server spawn failed", e))
  child.unref()

  const ok = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title: "VS Next: starting local model…" },
    async () => {
      for (let i = 0; i < 90; i++) {
        if ((await health(port)) === 200) return true // 503 = still loading
        await sleep(1000)
      }
      return false
    },
  )
  if (!ok) void vscode.window.showWarningMessage("VS Next: local model did not become ready within 90 seconds.")
  return ok
}

// shortcut: kills every llama-server.exe of this user; acceptable as VS Next owns it.
export async function stopModelServer(): Promise<void> {
  if (process.platform === "win32") {
    await exec("taskkill", ["/IM", "llama-server.exe", "/T", "/F"]).catch(() => undefined)
  }
  void vscode.window.showInformationMessage("VS Next: local model stopped.")
}
