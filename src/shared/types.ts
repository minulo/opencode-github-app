import type { Route } from "../gui/nav"

export type CheckState = "success" | "failure" | "pending" | "neutral" | "none"

export type ReviewDecision = "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null

export type Label = { name: string; color: string }

/** Someone who worked on a pull request's branch. A commit author git couldn't match to a GitHub account has a name and no login. */
export type Person = { login?: string; name: string; avatar?: string }

/** A GitHub issue or pull request, addressed as `owner/name#number`. */
export type ItemRef = { repo: string; number: number }

export type SessionLink = {
  sessionID?: string
  directory: string
  branch: string
  updatedAt: number
}

export type PullSummary = {
  kind: "pull"
  repo: string
  number: number
  title: string
  url: string
  author: string
  isDraft: boolean
  state: "OPEN" | "CLOSED" | "MERGED"
  headRef: string
  baseRef: string
  updatedAt: string
  checks: CheckState
  reviewDecision: ReviewDecision
  additions: number
  deletions: number
  /** Missing from a summary kept from before lists showed labels. */
  labels?: Label[]
  /** Its author, then who committed to its branch, newest first. Missing from a summary kept from before lists showed faces. */
  contributors?: Person[]
  comments: number
}

export type IssueSummary = {
  kind: "issue"
  repo: string
  number: number
  title: string
  url: string
  author: string
  state: "OPEN" | "CLOSED"
  labels: Label[]
  updatedAt: string
  comments: number
}

export type Item = PullSummary | IssueSummary

export type Inbox = {
  viewer: string
  reviewRequests: PullSummary[]
  pulls: PullSummary[]
  issues: IssueSummary[]
  links: Record<string, SessionLink>
  fetchedAt: number
}

export type RepoOverview = {
  repo: string
  directory: string
  defaultBranch: string
  issues: IssueSummary[]
  pulls: PullSummary[]
  links: Record<string, SessionLink>
}

export type Check = {
  name: string
  workflow?: string
  state: CheckState
  status: string
  conclusion: string | null
  url?: string
  runId?: number
  startedAt?: string
  completedAt?: string
}

export type ChecksSummary = { passed: number; failed: number; pending: number; skipped: number; total: number }

export type TimelineEntry = {
  id: string
  type: "comment" | "review"
  author: string
  body: string
  createdAt: string
  url?: string
  state?: string
}

/** One thing that happened on an issue or pull request, in the order GitHub shows it. */
export type TimelineItem =
  | { kind: "comment"; id: string; author: string; body: string; createdAt: string; url?: string }
  | { kind: "review"; id: string; reviewId?: number; author: string; body: string; state: string; createdAt: string; url?: string }
  | { kind: "commit"; id: string; sha: string; message: string; author: string; createdAt: string; url?: string }
  | {
      kind: "event"
      id: string
      /** GitHub's name for the event, such as `merged` or `review_requested`. */
      event: string
      actor: string
      /** What the actor did, to read after their name: "closed this". */
      text: string
      createdAt: string
      /** The issue or pull request that mentioned this one. */
      source?: ItemRef & { kind: "pull" | "issue"; title: string }
    }

/** Everything under the description of an issue or pull request. */
export type Conversation = {
  items: TimelineItem[]
  /** For each review comment, by id: the review it belongs to and the code it was written on. */
  comments: Record<string, { reviewId?: number; diffHunk?: string }>
}

export type PullCommit = { sha: string; message: string; body?: string; author: string; date: string; url: string; verified: boolean }

export type ReviewThread = {
  id: string
  path: string
  line: number | null
  isResolved: boolean
  isOutdated: boolean
  comments: Array<{ id: number; author: string; body: string; createdAt: string; url: string }>
}

export type Reviewer = { login: string; state: string }

export type PullDetail = PullSummary & {
  body: string
  headSha: string
  headRepo: string | null
  mergeable: string
  mergeStateStatus: string
  labels: Label[]
  assignees: string[]
  reviewers: Reviewer[]
  changedFiles: number
  commits: number
  checkRuns: Check[]
  checksSummary: ChecksSummary
  timeline: TimelineEntry[]
  threads: ReviewThread[]
  mergeMethods: { merge: boolean; squash: boolean; rebase: boolean }
  autoMerge: boolean
  viewerCanMerge: boolean
  link?: SessionLink
  agentMerge?: AgentMergeJob
}

export type PullFile = {
  path: string
  previousPath?: string
  status: string
  additions: number
  deletions: number
  patch?: string
}

export type ReviewComment = {
  id: number
  path: string
  line: number | null
  side: "LEFT" | "RIGHT"
  body: string
  author: string
  createdAt: string
  url: string
  inReplyTo?: number
  outdated: boolean
}

export type PullFiles = {
  headSha: string
  files: PullFile[]
  comments: ReviewComment[]
}

export type IssueDetail = IssueSummary & {
  body: string
  assignees: string[]
  timeline: TimelineEntry[]
  link?: SessionLink
}

export type DraftComment = { path: string; line: number; side: "LEFT" | "RIGHT"; body: string }

export type ReviewEvent = "APPROVE" | "REQUEST_CHANGES" | "COMMENT"

export type MergeMethod = "squash" | "merge" | "rebase"

/** One file a folder has changed: lines added and deleted. A binary file counts no lines. */
export type FileChange = { path: string; additions: number; deletions: number }

/**
 * What a folder has changed since its branch left the default branch: its commits, its staged and unstaged edits, and
 * its new files. Files are sorted with the most changed lines first.
 */
export type LocalChanges = { base: string; additions: number; deletions: number; files: FileChange[] }

export type BranchStatus = {
  directory: string
  repo?: string
  branch?: string
  defaultBranch?: string
  pull?: PullSummary & { checksSummary: ChecksSummary; mergeStateStatus: string; mergeable: string }
  agentMerge?: AgentMergeJob
  /** What the folder has changed against its default branch, as Copilot's Changes pill shows it. */
  changes?: LocalChanges
  error?: string
}

export type AgentMergeStatus =
  | "watching"
  | "fixing"
  | "waiting-review"
  | "ready"
  | "merging"
  | "merged"
  | "blocked"
  | "stopped"
  | "closed"

export type AgentMergeOptions = {
  fixChecks: boolean
  addressFeedback: boolean
  merge: boolean
  method: MergeMethod
  maxAttempts: number
}

export type AgentMergeJob = AgentMergeOptions & {
  repo: string
  number: number
  title: string
  url: string
  sessionID: string
  directory: string
  status: AgentMergeStatus
  detail: string
  attempts: number
  handledCheckSha?: string
  handledComments: number[]
  handledReviews: string[]
  lastPromptAt?: number
  createdAt: number
  updatedAt: number
  nextCheckAt?: number
}

export type SessionMode = "build" | "plan" | "autopilot"

/** A saved GitHub search, shown as a view in the Pull requests or Issues list. */
export type SavedView = { id: string; name: string; kind: "pull" | "issue"; query: string }

export type Settings = {
  searchRoots: string[]
  cloneRoot: string
  branchPrefix: string
  sessionAgent: SessionMode
  pollSeconds: number
  mergeMethod: MergeMethod
  maxAttempts: number
  deleteBranch: boolean
  /** Repositories you added to the list. */
  pinned: string[]
  /** Repositories you removed from the list: their sessions stay out of it until you add them again. */
  removed: string[]
  /** Where new chats run: a folder outside any repository. */
  chatsFolder: string
  views: SavedView[]
}

export type GhStatus = {
  ok: boolean
  gh?: string
  version?: string
  user?: string
  error?: string
}

export type StartIntent = "work" | "review"

export type StartInput = ItemRef & {
  kind: "issue" | "pull"
  intent?: StartIntent
  agent?: SessionMode
}

export type StartResult = {
  directory: string
  branch: string
  title: string
  prompt: string
  sessionID?: string
  reused: boolean
  /** The repository the session works in. */
  repo?: string
}

export type PromptIntent = "fix-checks" | "address-feedback" | "review" | "continue" | "fix-thread"

export type RepoSource = "local" | "owned" | "contributed" | "member" | "pinned" | "search"

export type RepoEntry = {
  repo: string
  url: string
  description?: string
  isPrivate: boolean
  isFork: boolean
  isArchived: boolean
  pushedAt?: string
  defaultBranch?: string
  permission?: string
  openIssues?: number
  openPulls?: number
  /** The main checkout on this machine, when the repository is cloned. */
  local?: { directory: string; branch?: string }
  sources: RepoSource[]
  pinned: boolean
  sessions: number
}

export type Repositories = {
  viewer: string
  repos: RepoEntry[]
  /** How many repositories you can access on GitHub. */
  accessible: number
  /** Whether every accessible repository is listed, not just yours and the ones you contribute to. */
  complete: boolean
  fetchedAt: number
}

export type SessionEntry = {
  id: string
  title: string
  directory: string
  repo?: string
  branch?: string
  status: "running" | "idle"
  worktree: boolean
  agent?: string
  createdAt: number
  updatedAt: number
  item?: { kind: "issue" | "pull"; number: number; intent?: string }
  automation?: boolean
  /** When the agent's last run ended. */
  idleAt?: number
  /** When the user last looked at the session in the app. */
  viewedAt?: number
  /** How the last run ended. */
  outcome?: "succeeded" | "failed" | "interrupted"
  archived?: boolean
  /** The chat whose agent prepared this session. */
  from?: string
}

/** The newest pull request of a session's branch, in any state. */
export type BranchPull = {
  repo: string
  number: number
  title: string
  url: string
  state: "OPEN" | "CLOSED" | "MERGED"
  isDraft: boolean
  checks: CheckState
}

/** A branch of a repository, as `repo\nbranch`: the key of the pull request found for it. */
export function branchKey(repo: string, branch: string) {
  return `${repo}\n${branch}`
}

export type NewSessionInput = {
  repo?: string
  directory?: string
  workspace: "worktree" | "checkout"
  base?: string
  branch?: string
  agent?: SessionMode
  model?: { providerID: string; id: string; variant?: string }
  /** What the session's composer starts with. It is not sent: the user sends it. */
  prompt?: string
  title?: string
}

export type PullAction = "ready" | "draft" | "close" | "reopen" | "update-branch" | "rerun-failed" | "copilot-review" | "add-reviewers"

export type IssueAction = "close" | "reopen" | "assign-me" | "assign-copilot"

export type GitHubNotification = {
  id: string
  reason: string
  unread: boolean
  updatedAt: string
  repo: string
  title: string
  kind: "pull" | "issue" | "release" | "discussion" | "checks" | "commit" | "other"
  number?: number
  url: string
}

export type AutomationEntry = {
  id: string
  name: string
  directory: string
  repo?: string
  schedule: string
  trigger: { type: string; at?: string; every?: string; cron?: string }
  status: "active" | "paused" | "done"
  nextDueAt?: number
  lastRunAt?: number
  lastOutcome?: string
  lastOutput?: string
  runCount: number
  prompt?: string
  sessionID?: string
}

export type AutomationTrigger =
  | { type: "every"; every: string }
  | { type: "cron"; cron: string }
  | { type: "at"; at: string }

export type ChangedEvent = {
  scope: "inbox" | "pull" | "branch" | "settings" | "repos" | "sessions" | "automations" | "notifications"
  repo?: string
  number?: number
  directory?: string
}

export type AgentMergeEvent = { job: AgentMergeJob }

export const itemKey = (ref: ItemRef) => `${ref.repo}#${ref.number}`

/** An agent's tool asks the GitHub panel of its session to show a page. */
export type OpenEvent = { sessionID: string; route: Route }

/** An agent's tool prepared a session: its message box gets the prompt once the session is on screen. */
export type PreparedEvent = { sessionID: string; title: string; prompt: string; route: Route }

/** One of the agent tools, as the settings page lists it: whether it only reads, only moves the panel, or changes something. */
export type ToolSummary = { name: string; description: string; kind: "read" | "panel" | "change" }
