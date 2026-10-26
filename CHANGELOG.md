# Changelog

Every version of the extension, newest first. A version tag `v<version>` publishes the section of that version as the GitHub release notes, so add the section before tagging.

## 1.0.0 - 2026-10-26

### Added

* **Format Document** (Shift+Alt+F) for `.kva` files: one space between the words of a command, none before `,` and `)` or after `(`, spaces around the comparisons of a `where`, keywords in one case (`kvaFormatter.keywordCase`: `lower`, `upper` or `preserve`), comments without indentation, no trailing spaces, at most one blank line in a row, one newline at the end. Strings, backtick keys, JSON documents and the Lua code of `eval` are kept exactly as written; keys, fields and values keep their case.
* Problems shown as you type, at the place KivaDB would point to: unknown command, text value without quotes, purely numeric key, reserved word used as a key, quoted key, text or document never closed. `kvaFormatter.lint` turns them off.
