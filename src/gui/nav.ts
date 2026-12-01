import type { ItemRef } from "../shared/types"

export type PullTab = "conversation" | "commits" | "checks" | "files"

export type RepoTab = "pulls" | "issues"

/** A page of the GitHub panel. Each one but home is also a page on github.com. */
export type Route =
  | { page: "home" }
  | { page: "repo"; repo: string; tab?: RepoTab }
  | ({ page: "pull"; tab?: PullTab } & ItemRef)
  | ({ page: "issue" } & ItemRef)

/** The pages visited, oldest first, and which of them is on screen. */
export type History = { entries: readonly Route[]; index: number }

export const HOME: Route = { page: "home" }

export const initial: History = { entries: [HOME], index: 0 }

const LIMIT = 50

/** What a route shows, whichever of its tabs is open: two routes with the same place are one page. */
export function place(route: Route) {
  if (route.page === "home") return "home"
  if (route.page === "repo") return `repo:${route.repo}`
  return `${route.page}:${route.repo}#${route.number}`
}

export function current(history: History): Route {
  return history.entries[history.index] ?? HOME
}

/** Goes to a page, dropping the pages ahead. Another tab of the page on screen takes its place in the history. */
export function visit(history: History, route: Route): History {
  const here = current(history)
  if (place(here) === place(route)) {
    const entries = [...history.entries]
    entries[history.index] = route
    return { entries, index: history.index }
  }
  const entries = [...history.entries.slice(0, history.index + 1), route].slice(-LIMIT)
  return { entries, index: entries.length - 1 }
}

/** Puts a page in the place of the one on screen, as a redirect does: back does not return to the page it replaced. */
export function replace(history: History, route: Route): History {
  const entries = [...history.entries]
  entries[history.index] = route
  return { entries, index: history.index }
}

const REPO_NAME = /^[\w.-]+\/[\w.-]+$/
const PULL_TAB_NAMES: readonly string[] = ["conversation", "commits", "checks", "files"]
const REPO_TAB_NAMES: readonly string[] = ["pulls", "issues"]

/** A route read from text someone else may have written: only a page's address, and only when it is one. */
function toRoute(raw: unknown): Route | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const { page, repo, number, tab } = raw as Record<string, unknown>
  if (page === "home") return HOME
  if (typeof repo !== "string" || !REPO_NAME.test(repo)) return undefined
  if (page === "repo") {
    if (tab === undefined) return { page, repo }
    return typeof tab === "string" && REPO_TAB_NAMES.includes(tab) ? { page, repo, tab: tab as RepoTab } : undefined
  }
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1) return undefined
  if (page === "issue") return { page, repo, number }
  if (page !== "pull") return undefined
  if (tab === undefined) return { page, repo, number }
  return typeof tab === "string" && PULL_TAB_NAMES.includes(tab) ? { page, repo, number, tab: tab as PullTab } : undefined
}

/** The history as text, to keep while the panel is set up again. */
export function encode(history: History) {
  return JSON.stringify(history)
}

/** The history `encode` wrote. Anything else, or a history with a page that is not one, reads as a fresh history. */
export function decode(text: string | undefined): History {
  if (!text) return initial
  try {
    const raw = JSON.parse(text) as { entries?: unknown; index?: unknown } | null
    if (!raw || !Array.isArray(raw.entries) || !raw.entries.length || raw.entries.length > LIMIT) return initial
    const entries = raw.entries.map(toRoute)
    const index = raw.index
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= entries.length) return initial
    if (entries.some((entry) => !entry)) return initial
    return { entries: entries as Route[], index }
  } catch {
    return initial
  }
}

export function canBack(history: History) {
  return history.index > 0
}

export function canForward(history: History) {
  return history.index < history.entries.length - 1
}

export function back(history: History): History {
  return canBack(history) ? { entries: history.entries, index: history.index - 1 } : history
}

export function forward(history: History): History {
  return canForward(history) ? { entries: history.entries, index: history.index + 1 } : history
}

const PULL_TABS: Record<string, PullTab> = { files: "files", changes: "files", commits: "commits", checks: "checks" }

/** The first path segments github.com uses for its own pages, which are no one's account. */
const RESERVED = new Set(["settings", "orgs", "notifications", "marketplace", "features", "sponsors", "topics", "search", "login", "pulls", "issues", "apps"])

/** The panel page for a github.com address, when the panel has one. Every other address is the browser's. */
export function parseUrl(href: string): Route | undefined {
  const match = href.match(/^https?:\/\/(?:www\.)?github\.com\/([^/?#\s]+)\/([^/?#\s]+)((?:\/[^?#\s]*)?)(?:[?#]\S*)?$/)
  if (!match) return undefined
  const [, owner, name, rest] = match
  if (RESERVED.has(owner)) return undefined
  const repo = `${owner}/${name.replace(/\.git$/, "")}`
  const parts = rest.split("/").filter(Boolean)
  if (parts.length === 0) return { page: "repo", repo }
  if (parts.length === 1 && (parts[0] === "pulls" || parts[0] === "issues")) return { page: "repo", repo, tab: parts[0] }
  if (!/^\d+$/.test(parts[1] ?? "")) return undefined
  const number = Number(parts[1])
  if (parts[0] === "issues" && parts.length === 2) return { page: "issue", repo, number }
  if (parts[0] !== "pull") return undefined
  if (parts.length === 2) return { page: "pull", repo, number }
  const tab = PULL_TABS[parts[2]]
  return tab && parts.length === 3 ? { page: "pull", repo, number, tab } : undefined
}

/** The address of a page on github.com. Home has none. */
export function urlOf(route: Route): string | undefined {
  if (route.page === "home") return undefined
  const base = `https://github.com/${route.repo}`
  if (route.page === "repo") return route.tab ? `${base}/${route.tab}` : base
  if (route.page === "issue") return `${base}/issues/${route.number}`
  return `${base}/pull/${route.number}${route.tab && route.tab !== "conversation" ? `/${route.tab}` : ""}`
}

/** The trail from home to a page, as GitHub shows it above a pull request or issue. */
export function crumbs(route: Route): Array<{ label: string; route: Route }> {
  const trail: Array<{ label: string; route: Route }> = [{ label: "GitHub", route: HOME }]
  if (route.page === "home") return trail
  trail.push({ label: route.repo, route: { page: "repo", repo: route.repo } })
  if (route.page === "repo") return trail
  trail.push(
    route.page === "pull"
      ? { label: "Pull requests", route: { page: "repo", repo: route.repo, tab: "pulls" } }
      : { label: "Issues", route: { page: "repo", repo: route.repo, tab: "issues" } },
  )
  trail.push({ label: `#${route.number}`, route: route.page === "pull" ? { page: "pull", repo: route.repo, number: route.number } : route })
  return trail
}
