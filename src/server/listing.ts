import type { Settings } from "../shared/types"

type Lists = Pick<Settings, "pinned" | "removed">

/**
 * The list after adding a repository to it or removing it. A removed repository is remembered, so that its sessions
 * stay out of the list until it is added again. A repository already in the list keeps its place.
 */
export function relist(settings: Lists, repo: string, listed: boolean): Lists {
  const removed = settings.removed.filter((name) => name !== repo)
  if (listed) return { pinned: settings.pinned.includes(repo) ? [...settings.pinned] : [...settings.pinned, repo], removed }
  return { pinned: settings.pinned.filter((name) => name !== repo), removed: [...removed, repo] }
}

/** The list after adding several repositories to it, or removing them, in the order given. */
export function relistAll(settings: Lists, repos: readonly string[], listed: boolean): Lists {
  return repos.reduce((lists, repo) => relist(lists, repo, listed), { pinned: [...settings.pinned], removed: [...settings.removed] })
}
