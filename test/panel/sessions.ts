import { relist, relistAll } from "../../src/server/listing"
import type { BranchPull, RepoEntry, Repositories, SessionEntry, Settings } from "../../src/shared/types"

/** What the tests of the session list have in it, and the plugin's server part that knows of it. */

export type Handler = (input: never) => unknown

export const repo = (name: string, fields: Partial<RepoEntry> = {}): RepoEntry => ({
  repo: name,
  url: `https://github.com/${name}`,
  isPrivate: false,
  isFork: false,
  isArchived: false,
  sources: ["contributed"],
  pinned: false,
  sessions: 0,
  ...fields,
})

export const repositories: Repositories = {
  viewer: "mona",
  accessible: 3,
  complete: true,
  fetchedAt: Date.now(),
  repos: [
    repo("acme/app", { local: { directory: "/Users/m/Code/app", branch: "main" }, sessions: 3 }),
    repo("acme/docs"),
    repo("acme/site", { local: { directory: "/Users/m/Code/site", branch: "main" } }),
  ],
}

export const SETTINGS: Settings = {
  searchRoots: ["~/Code"],
  cloneRoot: "~/Code",
  branchPrefix: "issue-",
  sessionAgent: "build",
  pollSeconds: 60,
  mergeMethod: "squash",
  maxAttempts: 5,
  deleteBranch: true,
  pinned: [],
  removed: [],
  chatsFolder: "~/OpenCode Chats",
  views: [],
}

export const entry = (id: string, fields: Partial<SessionEntry>): SessionEntry => ({
  id,
  title: id,
  directory: `/work/${id}`,
  status: "idle",
  worktree: false,
  createdAt: 1,
  updatedAt: 1,
  ...fields,
})

/** One session of each kind: working, finished while away, failed, and a chat looked at since it finished. */
export const SESSIONS = [
  entry("ses_work", { title: "Retry uploads", repo: "acme/app", branch: "retry-upload", worktree: true, status: "running", updatedAt: 50 }),
  entry("ses_done", { title: "Fix #3", repo: "acme/app", branch: "issue-3-uploads", worktree: true, idleAt: 40, viewedAt: 10, updatedAt: 40 }),
  entry("ses_failed", { title: "Spike", repo: "acme/app", branch: "spike", outcome: "failed", idleAt: 30, viewedAt: 35, updatedAt: 30 }),
  entry("ses_chat", { title: "What does the limiter do?", directory: "/Users/m/OpenCode Chats", idleAt: 20, viewedAt: 25, updatedAt: 20 }),
]

export const branchPull = (number: number, fields: Partial<BranchPull> = {}): BranchPull => ({
  repo: "acme/app",
  number,
  title: `Pull ${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  state: "OPEN",
  isDraft: false,
  checks: "none",
  ...fields,
})

export const PULLS: Record<string, BranchPull> = {
  "acme/app\nretry-upload": branchPull(7, { title: "Retry the upload when the connection drops", checks: "failure" }),
  "acme/app\nissue-3-uploads": branchPull(9, { title: "Give up later", state: "MERGED", checks: "success" }),
}

/** The plugin's server part, holding which sessions are archived and which repositories are in the list. */
export function server(all: SessionEntry[] = SESSIONS, archivedAtStart: string[] = []): Record<string, Handler> {
  const archived = new Set(archivedAtStart)
  let settings = SETTINGS
  const methods = {
    status: () => ({ ok: true, user: "mona" }),
    settings: () => settings,
    inbox: () => ({ viewer: "mona", reviewRequests: [], pulls: [], issues: [], links: {}, fetchedAt: Date.now() }),
    repositories: () => repositories,
    searchRepos: () => ({ repos: [] }),
    search: () => ({ items: [] }),
    sessions: (input: { archived?: boolean }) => ({ sessions: all.filter((session) => archived.has(session.id) === !!input.archived) }),
    sessionPulls: () => ({ pulls: PULLS }),
    archiveSession: (input: { sessionID: string; archived: boolean }) => {
      if (input.archived) archived.add(input.sessionID)
      else archived.delete(input.sessionID)
      return {}
    },
    listRepo: (input: { repo: string; listed: boolean }) => (settings = { ...settings, ...relist(settings, input.repo, input.listed) }),
    listRepos: (input: { repos: string[]; listed: boolean }) => (settings = { ...settings, ...relistAll(settings, input.repos, input.listed) }),
    addFolder: (input: { directory: string }) => ({ repo: "acme/tool", directory: input.directory }),
  }
  return methods as Record<string, Handler>
}
