export type CheckState = "success" | "failure" | "pending" | "neutral" | "none"

export type ReviewDecision = "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null

export type Label = { name: string; color: string }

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

export type BranchStatus = {
  directory: string
  repo?: string
  branch?: string
  defaultBranch?: string
  pull?: PullSummary & { checksSummary: ChecksSummary; mergeStateStatus: string; mergeable: string }
  agentMerge?: AgentMergeJob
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

export type Settings = {
  searchRoots: string[]
  cloneRoot: string
  branchPrefix: string
  sessionAgent: SessionMode
  pollSeconds: number
  mergeMethod: MergeMethod
  maxAttempts: number
  deleteBranch: boolean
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
  /** Create the session and send the prompt. When false, only the worktree is prepared and the prompt returned. */
  send: boolean
}

export type StartResult = {
  directory: string
  branch: string
  title: string
  prompt: string
  sessionID?: string
  reused: boolean
}

export type PromptIntent = "fix-checks" | "address-feedback" | "review" | "continue"

export type ChangedEvent = { scope: "inbox" | "pull" | "branch" | "settings"; repo?: string; number?: number; directory?: string }

export type AgentMergeEvent = { job: AgentMergeJob }

export const itemKey = (ref: ItemRef) => `${ref.repo}#${ref.number}`
