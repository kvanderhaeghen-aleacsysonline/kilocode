import * as vscode from "vscode"

import { ApiClient } from "./api/client"
import { config } from "./core/config"
import { disposeLogger, initLogger, logger } from "./core/logger"
import { type AcceptedInlineSuggestion, InlineEditProvider } from "./editor/inline-edit-provider"
import { JumpEditManager } from "./editor/jump-edit-manager"
import { initSyntaxHighlighter, reloadTheme } from "./editor/syntax-highlight-renderer"
import { registerStatusBarCommands, SweepStatusBar } from "./extension/status-bar"
import { ensureModelServer } from "./model-server"
import { CompletionServer } from "./services/completion-server"
import { DocumentTracker } from "./telemetry/document-tracker"

const COPILOT_STYLE_PROPOSED_API_EXTENSION_ID = "sr-team.nesweep"

/** `hybrid`: only jump edits; cursor ghost text is left to Copilot. */
export function createNesweep(context: vscode.ExtensionContext, hybrid = false): vscode.Disposable {
  const logChannel = initLogger()
  logger.info(`NESweep activated${hybrid ? " (hybrid: jump edits only)" : ""}`)
  initSyntaxHighlighter()

  const tracker = new DocumentTracker(context)
  const completionServer = new CompletionServer()
  const apiClient = new ApiClient(completionServer)
  const jumpEditManager = new JumpEditManager(hybrid)
  const provider = new InlineEditProvider(tracker, jumpEditManager, apiClient)
  let copilotStyleWarned = false

  const maybeWarnAboutCopilotStylePresentation = (): void => {
    if (!config.useCopilotStyleNextEditPresentation || copilotStyleWarned) return
    copilotStyleWarned = true
    void vscode.window.showWarningMessage(
      `NESweep Copilot-style next-edit presentation uses VS Code proposed API. ` +
        `It requires VS Code Insiders launched with --enable-proposed-api=${COPILOT_STYLE_PROPOSED_API_EXTENSION_ID}; ` +
        `otherwise VS Code may silently ignore the inline edit presentation fields.`,
    )
  }

  const refreshTheme = () => {
    reloadTheme()
    jumpEditManager.refreshJumpEditDecorations()
  }

  const handleCursorMove = (editor: vscode.TextEditor): void => {
    void provider.handleCursorMove(editor.document, editor.selection.active)
    jumpEditManager.handleCursorMove(editor.selection.active)
  }

  const statusBar = new SweepStatusBar(context, apiClient)

  const disposables: vscode.Disposable[] = [
    // Stable API: the metadata overload needs the inlineCompletionsAdditions proposal, which VS Code
    // refuses for non-Microsoft extensions outside --enable-proposed-api.
    vscode.languages.registerInlineCompletionItemProvider({ pattern: "**/*" }, provider),
    vscode.commands.registerCommand("sweep.triggerNextEdit", () => {
      vscode.commands.executeCommand("editor.action.inlineEdit.trigger")
    }),
    vscode.commands.registerCommand("sweep.acceptJumpEdit", () => jumpEditManager.acceptJumpEdit()),
    vscode.commands.registerCommand("sweep.acceptInlineEdit", (s: AcceptedInlineSuggestion | undefined) => {
      provider.handleInlineAccept(s)
    }),
    vscode.commands.registerCommand("sweep.dismissJumpEdit", () => jumpEditManager.dismissJumpEdit()),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document === vscode.window.activeTextEditor?.document) tracker.trackChange(event)
    }),
    vscode.workspace.onDidSaveTextDocument((document) => apiClient.handleDocumentSaved(document)),
    vscode.window.onDidChangeActiveColorTheme(() => refreshTheme()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("sweep.useCopilotStyleNextEditPresentation")) {
        if (config.useCopilotStyleNextEditPresentation) maybeWarnAboutCopilotStylePresentation()
        else copilotStyleWarned = false
      }
      // The colorTheme setting can update slightly after the active theme event.
      if (event.affectsConfiguration("workbench.colorTheme")) setTimeout(refreshTheme, 0)
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) {
        tracker.setActiveFile(editor.document)
        tracker.trackFileVisit(editor.document)
        handleCursorMove(editor)
      } else {
        tracker.setActiveFile(null)
      }
    }),
    vscode.window.onDidChangeTextEditorSelection((event) => {
      // Compare documents, not editor instances: VS Code may hand us a different TextEditor object.
      const activeDocument = vscode.window.activeTextEditor?.document
      if (!activeDocument || event.textEditor.document.uri.toString() !== activeDocument.uri.toString()) return
      tracker.trackSelectionChange(event.textEditor.document, event.selections)
      for (const selection of event.selections) tracker.trackCursorMovement(event.textEditor.document, selection.active)
      handleCursorMove(event.textEditor)
    }),
    tracker,
    jumpEditManager,
    statusBar,
    completionServer,
    logChannel,
    ...registerStatusBarCommands(context, completionServer),
  ]

  const active = vscode.window.activeTextEditor
  if (active) {
    tracker.setActiveFile(active.document)
    tracker.trackFileVisit(active.document)
    handleCursorMove(active)
  }

  maybeWarnAboutCopilotStylePresentation()
  // Fire-and-forget: start the local model, then probe the completion server.
  void (async () => {
    try {
      await ensureModelServer()
      await completionServer.ensureReachable()
    } catch (e) {
      logger.error("model server startup failed", e)
    }
  })()

  return new vscode.Disposable(() => {
    void tracker.flush() // persist the tracker tail (activate's deactivate did this)
    for (const d of disposables) d.dispose()
    disposeLogger()
  })
}
