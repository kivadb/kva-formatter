// Formats a .kva file. Only what cannot change the meaning is touched:
//
// * spacing between the words of a command: one space, none before `,` and
//   `)`, none after `(`; spaces around the comparisons of a `where`;
// * the case of the language's keywords (lower by default), never the case
//   of keys, fields or values;
// * comments lose their indentation, lines their trailing spaces, runs of
//   blank lines become one, and the file ends with one newline.
//
// Strings, backtick keys, JSON documents (even over several lines) and the
// Lua code of `eval` are kept exactly as written.

import { AFTER, command } from "./language";
import { isComment, isOpen, Token, tokenize } from "./lexer";

export type KeywordCase = "lower" | "upper" | "preserve";

export interface FormatOptions {
  keywordCase?: KeywordCase;
  /** Line ending of the result; by default the one the text uses. */
  eol?: "\n" | "\r\n";
}

/** Words KivaDB never accepts as bare keys (src/exec.rs RESERVED), minus the values true, false and null. */
const RESERVED = new Set([
  "set", "get", "update", "change", "del", "typeof", "scan", "stats", "compact", "exit", "quit", "clear", "help",
  "has", "print", "bump", "keys", "range", "string", "number", "boolean", "array", "object", "bytes", "and",
  "ttl", "to", "all", "limit", "reverse", "where", "return", "from", "similar",
]);

/** Commands whose arguments are keys: there, only reserved words are keywords. */
const KEY_COMMANDS = new Set(["set", "get", "update", "del", "has", "typeof", "change", "bump", "convert", "keys", "scan", "range"]);
/** Commands whose arguments are free text or code: only the command itself changes case. */
const FREE_COMMANDS = new Set(["print", "eval", "script", "auth", "source", "subscribe", "unsubscribe", "config", "semantic"]);
const QUERY_COMMANDS = new Set(["count", "sum", "avg", "min", "max", "explain"]);

const CONDITION_WORDS = new Set(["and", "or", "not"]);
const SIMILAR_WORDS = new Set(["to", "where", "limit", "metric", "ef", "exact", "return", "cosine", "dot", "l2"]);
const OPERATOR = /(!=|>=|<=|=|<|>)/;

export function format(source: string, options: FormatOptions = {}): string {
  const eol = options.eol ?? (source.includes("\r\n") ? "\r\n" : "\n");
  const lines = source.split(/\r?\n/);
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      out.push("");
      i++;
    } else if (isComment(line)) {
      out.push(line.trim());
      i++;
    } else {
      const first = i;
      let text = line.trimStart();
      i++;
      while (isOpen(text) && i < lines.length) text += "\n" + lines[i++];
      if (isOpen(text)) {
        // Never closed: KivaDB refuses it anyway; leave it as it is.
        out.push(...lines.slice(first, i).map((l) => l.trimEnd()));
      } else {
        out.push(...formatCommand(text, options.keywordCase ?? "lower").split("\n").map((l) => l.trimEnd()));
      }
    }
  }
  // One blank line at most between blocks, none at the start or the end.
  const compact: string[] = [];
  for (const l of out) {
    if (l === "" && (compact.length === 0 || compact[compact.length - 1] === "")) continue;
    compact.push(l);
  }
  while (compact.length && compact[compact.length - 1] === "") compact.pop();
  return compact.length ? compact.join(eol) + eol : "";
}

/** One command, on one line or several (when it holds a JSON document). */
export function formatCommand(text: string, keywordCase: KeywordCase = "lower"): string {
  const tokens = splitConditions(tokenize(text));
  const words = tokens.map((t) => (t.kind === "word" ? t.text.toLowerCase() : ""));
  const name = words[0];
  const cmd = command(name);
  let out = "";
  let afterReturn = false;
  let inWhere = false;
  let inSimilar = false;
  tokens.forEach((t, i) => {
    let piece = t.text;
    if (t.kind === "word") {
      const w = words[i];
      if (isKeyword(i, w)) piece = applyCase(t.text, keywordCase);
      if (w === "return") afterReturn = true;
      if (w === "where") inWhere = true;
      if (w === "similar" && i === 1) inSimilar = true;
    }
    const prev = tokens[i - 1];
    const glue = !prev || t.text === "," || t.text === ")" || (prev.kind === "punct" && prev.text === "(");
    out += (glue ? "" : " ") + piece;
  });
  return out;

  function isKeyword(i: number, w: string): boolean {
    if (!/^[a-z_][a-z0-9_-]*$/.test(w) || afterReturn) return false;
    if (i === 0) return cmd !== undefined;
    if (!cmd || FREE_COMMANDS.has(name)) return false;
    if (i === 1 && cmd.subcommands?.includes(w)) return true;
    if (RESERVED.has(w)) return true;
    if (inWhere && CONDITION_WORDS.has(w)) return true;
    if (inSimilar && SIMILAR_WORDS.has(w)) return true;
    // set ... if not exists, del ... if exists
    if ((w === "if" && (words[i + 1] === "not" || words[i + 1] === "exists")) || (w === "not" && words[i - 1] === "if") || (w === "exists" && (words[i - 1] === "if" || words[i - 2] === "if"))) {
      return true;
    }
    if (KEY_COMMANDS.has(name)) return false;
    if (QUERY_COMMANDS.has(name) && (w === "group" || w === "by")) return true;
    return (cmd.options ?? []).some((o) => o.split(" ").includes(w)) || Object.values(AFTER).some((v) => v.includes(w)) || ["vector", "index", "user", "trigger", "workspace"].includes(w);
  }
}

function applyCase(word: string, keywordCase: KeywordCase): string {
  return keywordCase === "lower" ? word.toLowerCase() : keywordCase === "upper" ? word.toUpperCase() : word;
}

/** After `where`, `age>26` is three tokens: age, >, 26. */
function splitConditions(tokens: Token[]): Token[] {
  const out: Token[] = [];
  let inWhere = false;
  for (const t of tokens) {
    if (t.kind === "word" && t.text.toLowerCase() === "where") inWhere = true;
    if (!inWhere || t.kind !== "word" || !OPERATOR.test(t.text) || OPERATOR.test(t.text) && t.text.replace(OPERATOR, "") === "") {
      out.push(t);
      continue;
    }
    let offset = t.start;
    for (const part of t.text.split(OPERATOR).filter((p) => p !== "")) {
      out.push({ kind: "word", text: part, start: offset, end: offset + part.length });
      offset += part.length;
    }
  }
  return out;
}
