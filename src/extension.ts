// KivaDB Formatter: Format Document (Shift+Alt+F) for .kva files, and the
// problems KivaDB would report, shown while the file is written.

import * as vscode from "vscode";
import { format, KeywordCase } from "./format";
import { lint } from "./lint";

let problems: vscode.DiagnosticCollection;
const timers = new Map<string, NodeJS.Timeout>();

export function activate(context: vscode.ExtensionContext): void {
  problems = vscode.languages.createDiagnosticCollection("kva-formatter");
  context.subscriptions.push(
    problems,
    vscode.languages.registerDocumentFormattingEditProvider({ language: "kva" }, { provideDocumentFormattingEdits }),
    vscode.workspace.onDidOpenTextDocument(check),
    vscode.workspace.onDidChangeTextDocument((e) => schedule(e.document)),
    vscode.workspace.onDidCloseTextDocument((d) => problems.delete(d.uri)),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("kvaFormatter")) vscode.workspace.textDocuments.forEach(check);
    }),
  );
  vscode.workspace.textDocuments.forEach(check);
}

export function deactivate(): void {
  for (const t of timers.values()) clearTimeout(t);
}

function settings() {
  return vscode.workspace.getConfiguration("kvaFormatter");
}

function provideDocumentFormattingEdits(document: vscode.TextDocument): vscode.TextEdit[] {
  const text = document.getText();
  const formatted = format(text, {
    keywordCase: settings().get<KeywordCase>("keywordCase", "lower"),
    eol: document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n",
  });
  if (formatted === text) return [];
  const all = new vscode.Range(document.positionAt(0), document.positionAt(text.length));
  return [vscode.TextEdit.replace(all, formatted)];
}

function schedule(document: vscode.TextDocument): void {
  if (document.languageId !== "kva") return;
  const key = document.uri.toString();
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(() => check(document), 300));
}

function check(document: vscode.TextDocument): void {
  if (document.languageId !== "kva") return;
  if (!settings().get<boolean>("lint", true)) {
    problems.delete(document.uri);
    return;
  }
  const diagnostics = lint(document.getText()).map((p) => {
    const d = new vscode.Diagnostic(
      new vscode.Range(p.line, p.start, p.line, Math.max(p.end, p.start + 1)),
      p.message,
      p.severity === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning,
    );
    d.source = "kva";
    return d;
  });
  problems.set(document.uri, diagnostics);
}
