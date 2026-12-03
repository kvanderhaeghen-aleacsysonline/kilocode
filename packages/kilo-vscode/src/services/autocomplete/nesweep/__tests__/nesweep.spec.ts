import { describe, expect, it } from "bun:test"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { copilotConflicts } from "../copilot-check"
import { readConfig, serverArgs } from "../model-server"

const run = (opts: { ids?: string[]; enable?: unknown; nes?: unknown; hybrid?: boolean }) =>
  copilotConflicts(
    (_s, k) => (k === "enable" ? opts.enable : opts.nes),
    (id) => (opts.ids ?? []).includes(id),
    opts.hybrid,
  )

describe("copilotConflicts", () => {
  it("not installed -> false", () => expect(run({})).toBe(false))
  it("chat installed, enable undefined -> true", () => expect(run({ ids: ["GitHub.copilot-chat"] })).toBe(true))
  it("enable * false and NES false -> false", () =>
    expect(run({ ids: ["GitHub.copilot-chat"], enable: { "*": false }, nes: false })).toBe(false))
  it("enable * false but NES undefined -> true", () =>
    expect(run({ ids: ["GitHub.copilot-chat"], enable: { "*": false } })).toBe(true))
  it("legacy id -> true", () => expect(run({ ids: ["GitHub.copilot"] })).toBe(true))
})

describe("copilotConflicts (hybrid)", () => {
  const ids = ["GitHub.copilot-chat"]
  it("completions on, NES off -> false", () => expect(run({ ids, hybrid: true, nes: false })).toBe(false))
  it("NES on -> true", () => expect(run({ ids, hybrid: true })).toBe(true))
  it("completions off -> true", () => expect(run({ ids, hybrid: true, enable: { "*": false }, nes: false })).toBe(true))
  it("not installed -> false", () => expect(run({ hybrid: true })).toBe(false))
})

describe("model-server", () => {
  it("serverArgs matches install.ps1", () => {
    expect(serverArgs({ llamaServer: "x", model: "m/q:Q4", ctx: 8192, port: 1234 })).toEqual([
      "-hf", "m/q:Q4", "--host", "127.0.0.1", "--port", "1234", "-ngl", "99", "-c", "8192", "--cache-reuse", "256",
    ])
    expect(serverArgs({ llamaServer: "x", model: "m", ctx: 1 })[5]).toBe("18080")
  })

  it("readConfig valid / missing / invalid", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vsnext-"))
    const f = path.join(dir, "config.json")
    expect(readConfig(f)).toBeUndefined()
    fs.writeFileSync(f, "{not json")
    expect(readConfig(f)).toBeUndefined()
    fs.writeFileSync(f, JSON.stringify({ llamaServer: "a.exe", model: "m", ctx: 4096, port: 18081 }))
    expect(readConfig(f)).toEqual({ llamaServer: "a.exe", model: "m", ctx: 4096, port: 18081 })
    fs.rmSync(dir, { recursive: true })
  })
})
