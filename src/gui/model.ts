import type { BranchPull, RepoEntry, SessionEntry } from "../shared/types"
import { branchKey } from "../shared/types"

/** A list in the Pull requests or Issues view: a GitHub search with a name, in one repository when `repo` is set. */
export type ListView = { id: string; label: string; query: string; repo?: string }

export const PULL_VIEWS: readonly ListView[] = [
  { id: "authored", label: "Authored by me", query: "is:open is:pr author:@me" },
  { id: "assigned", label: "Assigned to me", query: "is:open is:pr assignee:@me" },
  { id: "involved", label: "Involves me", query: "is:open is:pr involves:@me" },
  { id: "reviews", label: "Review requests", query: "is:open is:pr review-requested:@me" },
]

export const ISSUE_VIEWS: readonly ListView[] = [
  { id: "assigned", label: "Assigned to me", query: "is:open is:issue assignee:@me" },
  { id: "created", label: "Created by me", query: "is:open is:issue author:@me" },
  { id: "mentioned", label: "Mentioning me", query: "is:open is:issue mentions:@me" },
  { id: "done", label: "Done", query: "is:closed is:issue involves:@me" },
]

/** Where an Agent Merge job is still going, or waits for the user. */
export const ACTIVE_JOBS: ReadonlySet<string> = new Set(["watching", "fixing", "waiting-review", "ready", "merging", "blocked"])

/** A session with the newest pull request of its branch, when it has one. */
export type SessionNode = SessionEntry & { pull?: BranchPull }

/** A repository in the Sessions tree. `entry` is missing when the catalog doesn't list the repository. */
export type Folder = { repo: string; entry?: RepoEntry; sessions: SessionNode[] }

export type SessionTree = {
  /** Sessions outside any repository, newest first. */
  chats: SessionNode[]
  /** Repositories with sessions, by their newest session, then repositories you added without any. */
  folders: Folder[]
  /** Repositories not in the list, for Add repository: cloned ones first. */
  available: RepoEntry[]
}

/**
 * The Sessions list: chats, then sessions under their repository. It holds the repositories you added and the ones with
 * sessions, less the ones you removed, whose sessions leave with them; the session on screen always stays. A filter
 * keeps a repository whose name matches with all of its sessions, and otherwise only the sessions whose title or
 * branch matches.
 */
export function sessionTree(input: {
  sessions: readonly SessionEntry[]
  repos: readonly RepoEntry[]
  /** Repositories you added to the list. */
  added?: readonly string[]
  /** Repositories you removed from the list. */
  removed?: readonly string[]
  /** The newest pull request of each session's branch, by `repo\nbranch`. */
  pulls?: Readonly<Record<string, BranchPull>>
  /** The session on screen. */
  current?: string
  filter?: string
}): SessionTree {
  const text = input.filter?.trim().toLowerCase() ?? ""
  const hit = (...values: Array<string | undefined>) => !text || values.some((value) => value?.toLowerCase().includes(text))
  const catalog = new Map(input.repos.map((entry) => [entry.repo, entry]))
  const removed = new Set(input.removed ?? [])
  const added = new Set([...(input.added ?? []), ...input.repos.filter((entry) => entry.pinned).map((entry) => entry.repo)])
  const node = (session: SessionEntry): SessionNode => {
    const pull = session.repo && session.branch ? input.pulls?.[branchKey(session.repo, session.branch)] : undefined
    return pull ? { ...session, pull } : session
  }

  const newest = [...input.sessions].sort((a, b) => b.updatedAt - a.updatedAt)
  const grouped = new Map<string, SessionEntry[]>()
  for (const session of newest) {
    if (!session.repo) continue
    if (removed.has(session.repo) && session.id !== input.current) continue
    grouped.set(session.repo, [...(grouped.get(session.repo) ?? []), session])
  }

  const folders: Folder[] = []
  for (const [repo, sessions] of grouped) {
    const kept = hit(repo) ? sessions : sessions.filter((session) => hit(session.title, session.branch))
    if (kept.length) folders.push({ repo, entry: catalog.get(repo), sessions: kept.map(node) })
  }
  const listed = new Set(folders.map((folder) => folder.repo))
  for (const entry of input.repos) {
    if (added.has(entry.repo) && !removed.has(entry.repo) && !grouped.has(entry.repo) && hit(entry.repo)) {
      folders.push({ repo: entry.repo, entry, sessions: [] })
      listed.add(entry.repo)
    }
  }
  for (const repo of added) {
    if (!catalog.has(repo) && !removed.has(repo) && !grouped.has(repo) && hit(repo)) {
      folders.push({ repo, sessions: [] })
      listed.add(repo)
    }
  }

  const available = input.repos.filter((entry) => !listed.has(entry.repo) && !grouped.has(entry.repo) && hit(entry.repo))
  return {
    chats: newest.filter((session) => !session.repo && hit(session.title, session.branch)).map(node),
    folders,
    available: [...available.filter((entry) => entry.local), ...available.filter((entry) => !entry.local)],
  }
}

/**
 * What a session's row says the agent is doing, most urgent first: what waits for you, what is running, how the last
 * run ended, and nothing to report.
 */
export type SessionState = "approval" | "question" | "working" | "background" | "failed" | "stopped" | "unread" | "done" | "idle"

/** The work a session left running after its agent's run ended, counted by kind. */
export type Background = {
  shells: number
  subagents: number
  /** Jobs of any other kind, such as image, video and code mode jobs. */
  others: number
}

/** Counts running background jobs by kind. Nothing running is no background work at all. */
export function countBackground(jobs: ReadonlyArray<{ kind: string }>): Background | undefined {
  if (!jobs.length) return undefined
  const shells = jobs.filter((job) => job.kind === "shell").length
  const subagents = jobs.filter((job) => job.kind === "subagent").length
  return { shells, subagents, others: jobs.length - shells - subagents }
}

/** What the app knows about a session right now, from its synced data. */
export type LiveSession = {
  running?: boolean
  /** A tool call waits for the user's approval. */
  approval?: boolean
  /** The agent asked the user a question. */
  question?: boolean
  /** The session is the one on screen. */
  current?: boolean
  /** Shells, subagents and other jobs still running. OpenCode calls a session idle while they go on. */
  background?: Background
}

export function sessionState(entry: Pick<SessionEntry, "status" | "idleAt" | "viewedAt" | "outcome">, live: LiveSession = {}): SessionState {
  if (live.approval) return "approval"
  if (live.question) return "question"
  if (live.running || entry.status === "running") return "working"
  if (live.background) return "background"
  if (entry.outcome === "failed") return "failed"
  if (entry.outcome === "interrupted") return "stopped"
  if (!live.current && entry.idleAt && (!entry.viewedAt || entry.idleAt > entry.viewedAt)) return "unread"
  if (entry.outcome === "succeeded") return "done"
  return "idle"
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`

/** "1 shell", "2 shells and 1 subagent", "1 shell, 2 subagents and 3 other tasks". */
function backgroundParts(work: Background) {
  const named = [work.shells ? plural(work.shells, "shell") : "", work.subagents ? plural(work.subagents, "subagent") : ""].filter(Boolean)
  const parts = work.others ? [...named, plural(work.others, named.length ? "other task" : "task")] : named
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "work")
}

const STATE_LABELS: Record<Exclude<SessionState, "background">, string> = {
  approval: "Needs your approval",
  question: "Asked you a question",
  working: "Working",
  failed: "Failed",
  stopped: "Stopped before it finished",
  unread: "Finished while you were away",
  done: "Finished",
  idle: "Idle",
}

/** A state as a sentence: the name of its mark on hover and for screen readers. */
export function stateLabel(state: SessionState, background?: Background) {
  if (state !== "background") return STATE_LABELS[state]
  return `Running ${background ? backgroundParts(background) : "work"} in the background`
}

const STATE_WORDS: Partial<Record<SessionState, string>> = {
  approval: "Needs approval",
  question: "Asked a question",
  working: "Working",
  failed: "Failed",
  stopped: "Stopped",
  unread: "Done",
}

/** A state in the few words its row shows. A session that is done and seen, or idle, shows none. */
export function stateWords(state: SessionState, background?: Background) {
  if (state !== "background") return STATE_WORDS[state]
  if (!background) return "Running"
  const kinds = [background.shells, background.subagents, background.others].filter(Boolean).length
  if (kinds !== 1) return `${plural(background.shells + background.subagents + background.others, "task")} running`
  return `${backgroundParts(background)} running`
}
