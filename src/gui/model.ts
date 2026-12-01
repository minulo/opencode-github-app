import type { PullSummary, RepoEntry, SessionEntry } from "../shared/types"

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

/** A session with the open pull request of its branch, when it is one of yours. */
export type SessionNode = SessionEntry & { pull?: PullSummary }

/** A repository in the Sessions tree. `entry` is missing when the catalog doesn't list the repository. */
export type Folder = { repo: string; entry?: RepoEntry; sessions: SessionNode[] }

export type SessionTree = {
  /** Sessions outside any repository, newest first. */
  chats: SessionNode[]
  /** Repositories with sessions, by their newest session, then pinned repositories without any. */
  folders: Folder[]
  /** Cloned repositories that have no sessions yet. */
  more: RepoEntry[]
}

/**
 * The Sessions view: chats, then sessions under their repository. A filter keeps a repository whose name matches with
 * all of its sessions, and otherwise only the sessions whose title or branch matches.
 */
export function sessionTree(input: {
  sessions: readonly SessionEntry[]
  repos: readonly RepoEntry[]
  pulls: readonly PullSummary[]
  filter?: string
}): SessionTree {
  const text = input.filter?.trim().toLowerCase() ?? ""
  const hit = (...values: Array<string | undefined>) => !text || values.some((value) => value?.toLowerCase().includes(text))
  const catalog = new Map(input.repos.map((entry) => [entry.repo, entry]))
  const pulls = new Map(input.pulls.map((pull) => [`${pull.repo}\n${pull.headRef}`, pull]))
  const node = (session: SessionEntry): SessionNode => {
    const pull = session.repo && session.branch ? pulls.get(`${session.repo}\n${session.branch}`) : undefined
    return pull ? { ...session, pull } : session
  }

  const newest = [...input.sessions].sort((a, b) => b.updatedAt - a.updatedAt)
  const grouped = new Map<string, SessionEntry[]>()
  for (const session of newest) {
    if (session.repo) grouped.set(session.repo, [...(grouped.get(session.repo) ?? []), session])
  }

  const folders: Folder[] = []
  for (const [repo, sessions] of grouped) {
    const kept = hit(repo) ? sessions : sessions.filter((session) => hit(session.title, session.branch))
    if (kept.length) folders.push({ repo, entry: catalog.get(repo), sessions: kept.map(node) })
  }
  for (const entry of input.repos) {
    if (entry.pinned && !grouped.has(entry.repo) && hit(entry.repo)) folders.push({ repo: entry.repo, entry, sessions: [] })
  }

  return {
    chats: newest.filter((session) => !session.repo && hit(session.title, session.branch)).map(node),
    folders,
    more: input.repos.filter((entry) => entry.local && !entry.pinned && !grouped.has(entry.repo) && hit(entry.repo)),
  }
}

/** What a session's row says the agent is doing, most urgent first. */
export type SessionState = "approval" | "question" | "working" | "failed" | "unread" | "idle"

/** What the app knows about a session right now, from its synced data. */
export type LiveSession = {
  running?: boolean
  /** A tool call waits for the user's approval. */
  approval?: boolean
  /** The agent asked the user a question. */
  question?: boolean
  /** The session is the one on screen. */
  current?: boolean
}

export function sessionState(entry: Pick<SessionEntry, "status" | "idleAt" | "viewedAt" | "outcome">, live: LiveSession = {}): SessionState {
  if (live.approval) return "approval"
  if (live.question) return "question"
  if (live.running || entry.status === "running") return "working"
  if (entry.outcome === "failed") return "failed"
  if (!live.current && entry.idleAt && (!entry.viewedAt || entry.idleAt > entry.viewedAt)) return "unread"
  return "idle"
}
