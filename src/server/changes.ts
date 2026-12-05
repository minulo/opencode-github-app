import { readFile, stat } from "node:fs/promises"
import { join } from "node:path"
import type { FileChange, LocalChanges } from "../shared/types"
import { gitOk } from "./exec"

/** New files counted at most, and the largest one read, so a folder full of build output stays quick. */
const NEW_FILES = 200
const NEW_FILE_BYTES = 1_000_000

/** Reads `git diff --numstat`: lines added and deleted per file. A binary file, shown as "-", counts no lines. */
export function parseNumstat(text: string): FileChange[] {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const [added, deleted, ...path] = line.split("\t")
      return { path: path.join("\t"), additions: Number(added) || 0, deletions: Number(deleted) || 0 }
    })
}

/** The lines in a file, with or without a line break at the end. A binary file, one with a NUL byte, has none. */
export function countLines(content: Buffer): number {
  if (!content.length || content.includes(0)) return 0
  let lines = 0
  for (const byte of content) if (byte === 10) lines++
  return content[content.length - 1] === 10 ? lines : lines + 1
}

/** The lines of a new file, which git doesn't count until it is added. */
async function newFile(directory: string, path: string): Promise<FileChange> {
  const full = join(directory, path)
  const size = await stat(full).then((value) => (value.isFile() ? value.size : -1)).catch(() => -1)
  const additions = size >= 0 && size <= NEW_FILE_BYTES ? countLines(await readFile(full).catch(() => Buffer.alloc(0))) : 0
  return { path, additions, deletions: 0 }
}

/**
 * What a folder has changed since its branch left the default branch: its commits, its staged and unstaged edits, and
 * its new files, compared with where the branch started from the remote's default branch (or the local one when the
 * remote's isn't fetched). With neither, it is the uncommitted work alone. It fetches nothing, so it is quick enough to
 * run whenever the branch status is.
 */
export async function localChanges(directory: string, remote: string, base: string): Promise<LocalChanges | undefined> {
  let start: string | undefined
  for (const ref of [`refs/remotes/${remote}/${base}`, `refs/heads/${base}`]) {
    start = await gitOk(directory, ["merge-base", "HEAD", ref])
    if (start) break
  }
  const diff = await gitOk(directory, ["-c", "core.quotePath=false", "diff", "--numstat", "--no-renames", start ?? "HEAD"])
  if (diff === undefined) return undefined
  const untracked = (await gitOk(directory, ["ls-files", "--others", "--exclude-standard", "-z"])) ?? ""
  const added = await Promise.all(
    untracked
      .split("\0")
      .filter(Boolean)
      .slice(0, NEW_FILES)
      .map((path) => newFile(directory, path)),
  )
  const files = [...parseNumstat(diff), ...added].sort(
    (a, b) => b.additions + b.deletions - (a.additions + a.deletions) || a.path.localeCompare(b.path),
  )
  return {
    base,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    files,
  }
}
