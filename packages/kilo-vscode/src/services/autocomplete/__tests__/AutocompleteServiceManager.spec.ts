import { describe, it, expect, beforeAll, beforeEach, afterAll, mock } from "bun:test"
import * as vscode from "vscode"

const nesweepDispose = mock(() => {})
const copilotDispose = mock(() => {})
const createNesweep = mock((_context: unknown, _hybrid?: boolean) => ({ dispose: nesweepDispose }))
const registerCopilotCheck = mock((_context: unknown, _hybrid?: boolean) => ({ dispose: copilotDispose }))
const disableCopilotSuggestions = mock(async () => {})

mock.module("../nesweep/index", () => ({ createNesweep }))
// Keep the real exports (copilotConflicts is used by nesweep.spec.ts); mock.module is process-wide.
const realCopilotCheck = await import("../nesweep/copilot-check")
mock.module("../nesweep/copilot-check", () => ({
  ...realCopilotCheck,
  registerCopilotCheck,
  disableCopilotSuggestions,
}))

// The shared vscode preload mock has no MarkdownString; only the manager uses the status bar.
mock.module("../AutocompleteStatusBar", () => ({
  AutocompleteStatusBar: class {
    update = mock(() => {})
    dispose = mock(() => {})
  },
}))

const { AutocompleteServiceManager } = await import("../AutocompleteServiceManager")

type Mutable = Record<string, unknown>
const vs = vscode as unknown as { workspace: Mutable; languages: Mutable; window: Mutable; commands: Mutable } & Mutable

const config: Record<string, unknown> = {}
const fimDispose = mock(() => {})
const registerInline = mock((..._args: unknown[]) => ({ dispose: fimDispose }))
const original = {
  getConfiguration: vs.workspace.getConfiguration,
  registerInline: vs.languages.registerInlineCompletionItemProvider,
}

beforeAll(() => {
  vs.workspace.getConfiguration = () => ({
    get: <T>(key: string, fallback?: T) => (config[key] as T | undefined) ?? fallback,
    inspect: () => ({}),
    update: async () => {},
  })
  vs.languages.registerInlineCompletionItemProvider = registerInline
})

afterAll(() => {
  vs.workspace.getConfiguration = original.getConfiguration
  vs.languages.registerInlineCompletionItemProvider = original.registerInline
  vs.window.activeTextEditor = undefined
})

function createManager() {
  const context = { subscriptions: [] } as unknown as vscode.ExtensionContext
  const connection = {
    onStateChange: () => () => {},
    onEventFiltered: () => () => {},
    getConnectionState: () => "connected",
  }
  return new AutocompleteServiceManager(context, connection as never)
}

// The constructor kicks off load() itself; reload so tests see a settled state.
async function load(manager: InstanceType<typeof AutocompleteServiceManager>) {
  await manager.load()
  return manager
}

describe("AutocompleteServiceManager", () => {
  beforeEach(() => {
    for (const key of Object.keys(config)) delete config[key]
    config.enableAutoTrigger = false
    for (const fn of [
      nesweepDispose,
      copilotDispose,
      createNesweep,
      registerCopilotCheck,
      disableCopilotSuggestions,
      fimDispose,
      registerInline,
    ])
      fn.mockClear()
    vs.window.activeTextEditor = undefined
    AutocompleteServiceManager._resetInstance()
  })

  describe("codeSuggestion()", () => {
    it("does nothing when there is no active editor", async () => {
      config.mode = "fim"
      const manager = await load(createManager())
      const provide = mock(async () => [])
      ;(manager.inlineCompletionProvider as unknown as Mutable).provideInlineCompletionItems_Internal = provide

      await manager.codeSuggestion()

      expect(provide).not.toHaveBeenCalled()
    })

    it("triggers the native inline suggestion in nesweep mode instead of calling FIM", async () => {
      config.enableAutoTrigger = true
      config.mode = "nesweep"
      const manager = await load(createManager())
      const provide = mock(async () => [])
      ;(manager.inlineCompletionProvider as unknown as Mutable).provideInlineCompletionItems_Internal = provide
      vs.window.activeTextEditor = {}
      const exec = mock(async (..._args: unknown[]) => {})
      const original = vs.commands.executeCommand
      vs.commands.executeCommand = exec

      await manager.codeSuggestion()
      vs.commands.executeCommand = original

      expect(exec).toHaveBeenCalledWith("editor.action.inlineSuggest.trigger")
      expect(provide).not.toHaveBeenCalled()
    })
  })

  describe("ensureInlineCompletionProviderRegistration()", () => {
    it("registers the FIM provider when mode is fim, enabled and not snoozed", async () => {
      config.enableAutoTrigger = true
      config.mode = "fim"
      const manager = await load(createManager())

      expect(registerInline).toHaveBeenCalledTimes(1)
      expect(registerInline).toHaveBeenCalledWith(
        [{ scheme: "file" }, { scheme: "vscode-notebook-cell" }],
        manager.inlineCompletionProvider,
      )
      expect(createNesweep).not.toHaveBeenCalled()
    })

    it("does not register anything when snoozed", async () => {
      config.enableAutoTrigger = true
      config.mode = "fim"
      config.snoozeUntil = Date.now() + 60_000
      await load(createManager())

      expect(registerInline).not.toHaveBeenCalled()
      expect(createNesweep).not.toHaveBeenCalled()
    })

    it("registers NESweep and not FIM when mode is nesweep", async () => {
      config.enableAutoTrigger = true
      config.mode = "nesweep"
      await load(createManager())

      expect(createNesweep).toHaveBeenCalledTimes(1)
      expect(registerCopilotCheck).toHaveBeenCalledTimes(1)
      expect(registerInline).not.toHaveBeenCalled()
    })

    it("hybrid registers NESweep in jump-only mode and a hybrid Copilot check, not FIM", async () => {
      config.enableAutoTrigger = true
      config.mode = "hybrid"
      const manager = await load(createManager())

      expect(createNesweep).toHaveBeenCalledTimes(1)
      expect(createNesweep.mock.calls[0]?.[1]).toBe(true)
      expect(registerCopilotCheck.mock.calls[0]?.[1]).toBe(true)
      expect(registerInline).not.toHaveBeenCalled()

      // nesweep -> hybrid must re-create NESweep with the new flag
      config.mode = "nesweep"
      await manager.load()
      expect(createNesweep).toHaveBeenCalledTimes(2)
      expect(createNesweep.mock.calls[1]?.[1]).toBe(false)
    })

    it("defaults to nesweep for an unknown mode", async () => {
      config.enableAutoTrigger = true
      config.mode = "bogus"
      await load(createManager())

      expect(createNesweep).toHaveBeenCalledTimes(1)
      expect(registerInline).not.toHaveBeenCalled()
    })

    it("switching mode to fim disposes NESweep and registers FIM", async () => {
      config.enableAutoTrigger = true
      config.mode = "nesweep"
      const manager = await load(createManager())

      config.mode = "fim"
      await manager.load()

      expect(nesweepDispose).toHaveBeenCalledTimes(1)
      expect(copilotDispose).toHaveBeenCalledTimes(1)
      expect(registerInline).toHaveBeenCalledTimes(1)
    })

    it("switching mode to nesweep disposes the FIM provider", async () => {
      config.enableAutoTrigger = true
      config.mode = "fim"
      const manager = await load(createManager())

      config.mode = "nesweep"
      await manager.load()

      expect(fimDispose).toHaveBeenCalledTimes(1)
      expect(createNesweep).toHaveBeenCalledTimes(1)
    })

    it("disabling autotrigger registers neither engine and disposes NESweep", async () => {
      config.enableAutoTrigger = true
      config.mode = "nesweep"
      const manager = await load(createManager())

      config.enableAutoTrigger = false
      await manager.load()

      expect(nesweepDispose).toHaveBeenCalledTimes(1)
      expect(copilotDispose).toHaveBeenCalledTimes(1)
      expect(createNesweep).toHaveBeenCalledTimes(1)
      expect(registerInline).not.toHaveBeenCalled()
    })

    it("does not re-register when load() runs again with the same mode", async () => {
      config.enableAutoTrigger = true
      config.mode = "nesweep"
      const manager = await load(createManager())
      await manager.load()

      expect(createNesweep).toHaveBeenCalledTimes(1)
      expect(nesweepDispose).not.toHaveBeenCalled()
    })

    it("dispose() disposes the registered engine", async () => {
      config.enableAutoTrigger = true
      config.mode = "nesweep"
      const manager = await load(createManager())

      manager.dispose()

      expect(nesweepDispose).toHaveBeenCalledTimes(1)
      expect(copilotDispose).toHaveBeenCalledTimes(1)
    })
  })

  describe("snooze state helpers", () => {
    it("isSnoozed() returns false when snoozeUntil is not set", async () => {
      const manager = await load(createManager())
      expect(manager.isSnoozed()).toBe(false)
    })

    it("isSnoozed() returns false when snoozeUntil is in the past", async () => {
      config.snoozeUntil = Date.now() - 1000
      const manager = await load(createManager())
      expect(manager.isSnoozed()).toBe(false)
    })

    it("isSnoozed() returns true when snoozeUntil is in the future", async () => {
      config.snoozeUntil = Date.now() + 60_000
      const manager = await load(createManager())
      expect(manager.isSnoozed()).toBe(true)
    })
  })
})
