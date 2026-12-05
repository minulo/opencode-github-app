import type { ComposerPillRow, ComposerPillView } from "@opencode/plugin/gui"
import type { BranchStatus } from "../shared/types"

/** Files listed in the Changes pill's menu at most; the rest are counted in one row. */
const LISTED = 12

/** The added and deleted lines, as `+41 −2`. */
export const counts = (change: { additions: number; deletions: number }) => `+${change.additions} −${change.deletions}`

/**
 * The Changes pill above a session's composer, as in the Copilot app: the lines the session's folder has added and
 * deleted against its default branch. Its menu lists the files; with a pull request they open its Files tab, and without
 * one it offers to create it. Nothing when the folder has no changes or isn't a repository.
 */
export function changesPill(
  status: BranchStatus | undefined,
  run: { openFiles: () => void; createPull: () => void; refresh: () => void },
): ComposerPillView | undefined {
  const changes = status?.changes
  if (!status?.repo || !changes?.files.length) return undefined
  const pull = status.pull
  const count = changes.files.length
  const rows: ComposerPillRow[] = changes.files.slice(0, LISTED).map((file) => ({
    id: `file:${file.path}`,
    label: file.path,
    detail: counts(file),
    ...(pull ? { run: run.openFiles } : {}),
  }))
  if (count > LISTED) rows.push({ id: "more", label: `${count - LISTED} more file${count - LISTED === 1 ? "" : "s"}` })
  if (pull) rows.push({ id: "files", label: "Open the pull request's files", icon: "review", run: run.openFiles })
  else if (status.branch && status.branch !== status.defaultBranch)
    rows.push({ id: "create-pull", label: "Create pull request", icon: "plus", run: run.createPull })
  rows.push({ id: "refresh", label: "Refresh", icon: "refresh", run: run.refresh })
  return {
    label: `Changes ${counts(changes)}`,
    icon: "unified",
    title: `${count} file${count === 1 ? "" : "s"} changed against ${changes.base}`,
    rows,
  }
}
