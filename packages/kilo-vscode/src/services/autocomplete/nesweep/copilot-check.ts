import * as vscode from "vscode"
import { logger } from "./core/logger"

/**
 * True when Copilot's settings clash with VS Next.
 * Default mode: any Copilot inline suggestion or NES is on.
 * Hybrid mode: Copilot NES is on (it fights NESweep's jump edits) or Copilot completions are off (no ghost text).
 */
export function copilotConflicts(
  get: (section: string, key: string) => unknown,
  installed: (id: string) => boolean,
  hybrid = false,
): boolean {
  if (!installed("GitHub.copilot-chat") && !installed("GitHub.copilot")) return false
  const enable = get("github.copilot", "enable") as Record<string, unknown> | undefined
  const nes = get("github.copilot", "nextEditSuggestions.enabled") !== false
  if (hybrid) return nes || enable?.["*"] === false
  return enable?.["*"] !== false || nes
}

/** Default mode: Copilot completions and NES off. Hybrid: completions on, NES off. Copilot Chat is untouched. */
export async function disableCopilotSuggestions(hybrid = false): Promise<void> {
  const cfg = vscode.workspace.getConfiguration("github.copilot")
  const G = vscode.ConfigurationTarget.Global
  // Each update throws when Copilot is not installed.
  try {
    await cfg.update("enable", { ...(cfg.get<Record<string, boolean>>("enable") ?? {}), "*": hybrid }, G)
  } catch (e) {
    logger.warn("update github.copilot.enable failed", e)
  }
  try {
    await cfg.update("nextEditSuggestions.enabled", false, G)
  } catch (e) {
    logger.warn("disable github.copilot.nextEditSuggestions.enabled failed", e)
  }
}

const DISMISSED = "vsNext.copilotCheck.dismissed"
let showing = false

export function registerCopilotCheck(context: vscode.ExtensionContext, hybrid = false): vscode.Disposable {
  const check = async () => {
    if (showing || context.globalState.get(DISMISSED)) return
    const conflict = copilotConflicts(
      (section, key) => vscode.workspace.getConfiguration(section).get(key),
      (id) => vscode.extensions.getExtension(id) !== undefined,
      hybrid,
    )
    if (!conflict) return
    showing = true
    try {
      const off = hybrid ? "Fix Copilot settings" : "Turn off Copilot suggestions"
      const use = "Use Copilot instead"
      const never = "Don't ask again"
      const pick = await vscode.window.showWarningMessage(
        hybrid
          ? "VS Next hybrid mode: Copilot should do completions and VS Next the next edits. Turn Copilot completions on and its Next Edit Suggestions off? Copilot Chat keeps working."
          : "GitHub Copilot inline suggestions are on and will fight VS Next over Tab. Copilot Chat keeps working.",
        off,
        use,
        never,
      )
      if (pick === off) await disableCopilotSuggestions(hybrid)
      else if (pick === use)
        await vscode.workspace
          .getConfiguration("kilo-code.new.autocomplete")
          .update("enableAutoTrigger", false, vscode.ConfigurationTarget.Global)
      else if (pick === never) await context.globalState.update(DISMISSED, true)
    } finally {
      showing = false
    }
  }
  void check()
  return vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration("github.copilot")) void check()
  })
}
