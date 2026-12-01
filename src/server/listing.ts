import type { Settings } from "../shared/types"

/**
 * The list after adding a repository to it or removing it. A removed repository is remembered, so that its sessions
 * stay out of the list until it is added again.
 */
export function relist(settings: Pick<Settings, "pinned" | "removed">, repo: string, listed: boolean): Pick<Settings, "pinned" | "removed"> {
  const pinned = settings.pinned.filter((name) => name !== repo)
  const removed = settings.removed.filter((name) => name !== repo)
  return listed ? { pinned: [...pinned, repo], removed } : { pinned, removed: [...removed, repo] }
}
