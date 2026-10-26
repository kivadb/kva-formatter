// Problems KivaDB would report when running a .kva file, found while it is
// being written. The server stays the judge: these checks only catch the
// common mistakes, and never flag a command KivaDB accepts.

import { command } from "./language";
import { split, tokenize, Token } from "./lexer";

export interface Problem {
  /** 0-based line and columns. */
  line: number;
  start: number;
  end: number;
  message: string;
  severity: "error" | "warning";
}

const TYPES = new Set(["string", "number", "boolean", "null", "array", "object", "bytes"]);
const RESERVED = new Set([
  "set", "get", "update", "change", "del", "typeof", "scan", "stats", "compact", "exit", "quit", "clear", "help",
  "has", "print", "bump", "keys", "range", "string", "number", "boolean", "null", "array", "object", "bytes", "and",
  "ttl", "to", "all", "limit", "reverse", "where", "return", "from", "true", "false", "similar",
]);
/** Shell words KivaDB accepts besides the commands of the language table. */
const OTHER_COMMANDS = new Set(["h", "quit"]);

export function lint(source: string): Problem[] {
  const problems: Problem[] = [];
  const lines = source.split("\n");
  const { statements, unclosed } = split(source);

  // Positions inside the file of an offset inside a statement.
  const at = (stmtStart: number, offset: number) => {
    let pos = stmtStart + offset;
    for (let line = 0; line < lines.length; line++) {
      if (pos <= lines[line].length) return { line, col: pos };
      pos -= lines[line].length + 1;
    }
    return { line: lines.length - 1, col: 0 };
  };
  const report = (stmtStart: number, t: { start: number; end: number }, message: string, severity: Problem["severity"] = "error") => {
    const a = at(stmtStart, t.start);
    const b = at(stmtStart, t.end);
    problems.push({ line: a.line, start: a.col, end: b.line === a.line ? b.col : lines[a.line].replace(/\r$/, "").length, message, severity });
  };

  for (const s of statements) {
    const tokens = tokenize(s.text);
    const first = tokens[0];
    if (!first) continue;

    for (const t of tokens) {
      if ((t.kind === "string" || t.kind === "backtick") && (t.text.length < 2 || t.text[t.text.length - 1] !== t.text[0])) {
        report(s.start, t, `This text is never closed: add the closing ${t.text[0]}.`);
      }
    }

    const name = first.text.toLowerCase();
    if (first.kind !== "word" || (!command(name) && !OTHER_COMMANDS.has(name))) {
      report(s.start, first, `Unknown command '${first.text}'. Type 'help' in the KivaDB shell for the list.`);
      continue;
    }
    if (name === "set" || name === "update") checkWrite(s.start, tokens, name);
    else if (["get", "del", "has", "typeof"].includes(name)) checkKeys(s.start, tokens);
  }

  if (unclosed) {
    const firstLine = lines[unclosed.line].replace(/\r$/, "");
    problems.push({
      line: unclosed.line,
      start: firstLine.length - firstLine.trimStart().length,
      end: firstLine.length,
      message: "This command opens a { or [ that is never closed.",
      severity: "error",
    });
  }
  return problems;

  /** set|update [type] <key> <value> [...] [and <key> <value> ...] */
  function checkWrite(start: number, tokens: Token[], name: string): void {
    let i = 1;
    while (i < tokens.length) {
      if (tokens[i].kind === "word" && TYPES.has(tokens[i].text.toLowerCase()) && i + 2 < tokens.length) i++;
      const key = tokens[i];
      const value = tokens[i + 1];
      if (!key) return;
      if (!checkKey(start, key)) return;
      if (value && value.kind === "word" && !isBareValue(value.text)) {
        report(start, value, `String values like '${value.text}' must be quoted ("" or '').`);
      }
      if (!value) report(start, key, `'${name}' needs a value after the key.`);
      // Next part of an `and` chain.
      const next = tokens.findIndex((t, j) => j > i + 1 && t.kind === "word" && t.text.toLowerCase() === "and");
      if (next < 0) return;
      i = next + 1;
      // set a 1 and set b 2: the command may be repeated after and.
      if (tokens[i]?.kind === "word" && tokens[i].text.toLowerCase() === name) i++;
    }
  }

  /** get|del|has|typeof [type] <key> [and <key> ...], but not get where / similar / range. */
  function checkKeys(start: number, tokens: Token[]): void {
    const second = tokens[1]?.text.toLowerCase();
    if (!second || ["where", "similar", "range", "all"].includes(second)) return;
    let expectKey = true;
    for (let i = 1; i < tokens.length; i++) {
      const t = tokens[i];
      const w = t.kind === "word" ? t.text.toLowerCase() : "";
      if (expectKey) {
        // has a and has b: the command may be repeated after and.
        if (w === tokens[0].text.toLowerCase()) continue;
        if (TYPES.has(w) && tokens[i + 1] && tokens[i + 1].text.toLowerCase() !== "and") continue;
        checkKey(start, t);
        expectKey = false;
      } else if (w === "and") {
        expectKey = true;
      }
    }
  }

  /** Rules every key name follows (src/exec.rs). Returns false when the key is wrong. */
  function checkKey(start: number, key: Token): boolean {
    if (key.kind === "backtick") return true;
    if (key.kind === "string") {
      report(start, key, "Keys cannot use quotes. Use bare text, or backticks (`) for a reserved word.");
      return false;
    }
    if (key.kind !== "word") return true;
    const bare = key.text.split(/[.[]/)[0];
    if (/^\d+$/.test(bare)) {
      report(start, key, `'${bare}' cannot be a key: a key cannot be purely numeric.`);
      return false;
    }
    if (RESERVED.has(bare.toLowerCase())) {
      report(start, key, `'${bare}' is a reserved keyword and cannot be used as a key. Use backticks: \`${bare}\`.`);
      return false;
    }
    return true;
  }
}

/**
 * A value written without quotes that KivaDB accepts: number, true, false,
 * null, bytes. Words holding `:` or `.` are left to the server, so that the
 * check never flags a command KivaDB would run.
 */
function isBareValue(text: string): boolean {
  return (
    /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(text) ||
    /^(true|false|null)$/i.test(text) ||
    /^0x[0-9a-f]+$/i.test(text) ||
    /^b64:/i.test(text) ||
    /[:.]/.test(text)
  );
}
