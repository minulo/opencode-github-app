import type { Conversation, IssueDetail, Item, PullCommit, PullDetail, RepoEntry, SessionEntry } from "../src/shared/types"

// A small GitHub for the panel's tests: one repository, a pull request under review, and the issue it closes.

const hours = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString()

export const pull: PullDetail = {
  kind: "pull",
  repo: "acme/app",
  number: 7,
  title: "Retry the upload when the connection drops",
  url: "https://github.com/acme/app/pull/7",
  author: "mona",
  isDraft: false,
  state: "OPEN",
  headRef: "retry-upload",
  baseRef: "main",
  updatedAt: hours(1),
  checks: "failure",
  reviewDecision: "CHANGES_REQUESTED",
  additions: 128,
  deletions: 14,
  comments: 2,
  body: "Uploads failed for good on the first dropped connection.\n\nThis retries three times with a growing wait, and gives up with the last error. Closes #3.",
  headSha: "0f5571e",
  headRepo: "acme/app",
  mergeable: "MERGEABLE",
  mergeStateStatus: "BEHIND",
  labels: [
    { name: "bug", color: "d73a4a" },
    { name: "uploads", color: "0e8a16" },
  ],
  assignees: ["mona"],
  reviewers: [
    { login: "hubot", state: "CHANGES_REQUESTED" },
    { login: "octocat", state: "APPROVED" },
    { login: "defunkt", state: "REQUESTED" },
  ],
  changedFiles: 4,
  commits: 3,
  checkRuns: [
    { name: "unit tests", workflow: "CI", state: "failure", status: "completed", conclusion: "failure", url: "https://example.test/1", startedAt: hours(2), completedAt: hours(1.95) },
    { name: "lint", workflow: "CI", state: "success", status: "completed", conclusion: "success", url: "https://example.test/2", startedAt: hours(2), completedAt: hours(1.99) },
    { name: "build", workflow: "CI", state: "success", status: "completed", conclusion: "success", url: "https://example.test/3", startedAt: hours(2), completedAt: hours(1.9) },
  ],
  checksSummary: { passed: 2, failed: 1, pending: 0, skipped: 0, total: 3 },
  timeline: [],
  threads: [
    {
      id: "T1",
      path: "src/upload/retry.ts",
      line: 42,
      isResolved: false,
      isOutdated: false,
      comments: [
        { id: 71, author: "hubot", body: "What happens when `attempts` is 0? The loop never runs and we return `undefined`.", createdAt: hours(5), url: "https://example.test/c71" },
        { id: 73, author: "mona", body: "Good catch. I'll throw instead.", createdAt: hours(4), url: "https://example.test/c73" },
      ],
    },
    {
      id: "T2",
      path: "src/upload/client.ts",
      line: 12,
      isResolved: true,
      isOutdated: true,
      comments: [{ id: 72, author: "hubot", body: "Nit: name the constant.", createdAt: hours(5), url: "https://example.test/c72" }],
    },
  ],
  mergeMethods: { merge: false, squash: true, rebase: false },
  autoMerge: false,
  viewerCanMerge: true,
  link: { sessionID: "ses_1", directory: "/work/retry-upload", branch: "retry-upload", updatedAt: Date.now() },
}

export const conversation: Conversation = {
  items: [
    { kind: "commit", id: "a1b2c3d4", sha: "a1b2c3d4e5", message: "Retry uploads three times", author: "Mona", createdAt: hours(30) },
    { kind: "commit", id: "b2c3d4e5", sha: "b2c3d4e5f6", message: "Wait longer before each retry", author: "Mona", createdAt: hours(29) },
    { kind: "event", id: "E1", event: "review_requested", actor: "mona", text: "requested a review from @hubot", createdAt: hours(28) },
    { kind: "comment", id: "IC_1", author: "octocat", body: "Tried it on a flaky connection and it recovers. Is #12 related?", createdAt: hours(10), url: "https://example.test/ic1" },
    { kind: "review", id: "PRR_1", reviewId: 9001, author: "hubot", body: "Two things before this can go in.", state: "CHANGES_REQUESTED", createdAt: hours(5), url: "https://example.test/r1" },
    { kind: "review", id: "PRR_2", reviewId: 9002, author: "octocat", body: "", state: "APPROVED", createdAt: hours(4), url: "https://example.test/r2" },
    { kind: "commit", id: "c3d4e5f6", sha: "c3d4e5f6a7", message: "Throw when no attempts are allowed", author: "Mona", createdAt: hours(3) },
    { kind: "event", id: "E2", event: "cross-referenced", actor: "defunkt", text: "mentioned this in", createdAt: hours(2), source: { kind: "pull", repo: "acme/app", number: 12, title: "Share the retry helper with downloads" } },
    { kind: "event", id: "E3", event: "labeled", actor: "mona", text: "added the uploads label", createdAt: hours(1) },
  ],
  comments: {
    "71": { reviewId: 9001, diffHunk: "@@ -38,6 +38,9 @@ export async function retry<T>(run: () => Promise<T>, attempts: number) {\n   let last: unknown\n-  for (let i = 0; i <= attempts; i++) {\n+  for (let i = 0; i < attempts; i++) {\n+    await wait(i * 500)\n     try {" },
    "72": { reviewId: 9001, diffHunk: "@@ -10,3 +10,3 @@\n-const LIMIT = 3\n+const RETRIES = 3" },
  },
}

export const commits: PullCommit[] = [
  { sha: "a1b2c3d4e5", message: "Retry uploads three times", author: "mona", date: hours(30), url: "https://example.test/a1", verified: true },
  { sha: "b2c3d4e5f6", message: "Wait longer before each retry", author: "mona", date: hours(29), url: "https://example.test/b2", verified: true },
  { sha: "c3d4e5f6a7", message: "Throw when no attempts are allowed", author: "mona", date: hours(3), url: "https://example.test/c3", verified: false },
]

export const issue: IssueDetail = {
  kind: "issue",
  repo: "acme/app",
  number: 3,
  title: "Uploads fail for good when the connection drops",
  url: "https://github.com/acme/app/issues/3",
  author: "octocat",
  state: "OPEN",
  labels: [{ name: "bug", color: "d73a4a" }],
  updatedAt: hours(3),
  comments: 1,
  body: "A dropped connection in the middle of an upload ends it. The user has to start again.\n\nSeen with files over 100 MB.",
  assignees: ["mona"],
  timeline: [],
}

export const issueConversation: Conversation = {
  items: [
    { kind: "event", id: "E1", event: "labeled", actor: "octocat", text: "added the bug label", createdAt: hours(50) },
    { kind: "event", id: "E2", event: "assigned", actor: "mona", text: "self-assigned this", createdAt: hours(40) },
    { kind: "comment", id: "IC_1", author: "mona", body: "I can reproduce it. Working on it in #7.", createdAt: hours(31), url: "https://example.test/ic" },
    { kind: "event", id: "E3", event: "cross-referenced", actor: "mona", text: "mentioned this in", createdAt: hours(30), source: { kind: "pull", repo: "acme/app", number: 7, title: "Retry the upload when the connection drops" } },
  ],
  comments: {},
}

const summary = (number: number, title: string, fields: Partial<Item> = {}): Item =>
  ({
    kind: "pull",
    repo: "acme/app",
    number,
    title,
    url: `https://github.com/acme/app/pull/${number}`,
    author: "mona",
    isDraft: false,
    state: "OPEN",
    headRef: "x",
    baseRef: "main",
    updatedAt: hours(number),
    checks: number % 2 ? "success" : "failure",
    reviewDecision: number % 3 ? "REVIEW_REQUIRED" : "APPROVED",
    additions: 10,
    deletions: 2,
    comments: 1,
    ...fields,
  }) as Item

export const pulls = [summary(7, "Retry the upload when the connection drops"), summary(12, "Share the retry helper with downloads"), summary(15, "Drop Node 20", { isDraft: true } as never)]
export const issues: Item[] = [
  { kind: "issue", repo: "acme/app", number: 3, title: "Uploads fail for good when the connection drops", url: "https://github.com/acme/app/issues/3", author: "octocat", state: "OPEN", labels: [{ name: "bug", color: "d73a4a" }], updatedAt: hours(3), comments: 1 },
  { kind: "issue", repo: "acme/app", number: 9, title: "Document the upload limits", url: "https://github.com/acme/app/issues/9", author: "defunkt", state: "OPEN", labels: [], updatedAt: hours(80), comments: 0 },
]

export const repos: RepoEntry[] = [
  { repo: "acme/app", url: "https://github.com/acme/app", description: "The upload service.", isPrivate: false, isFork: false, isArchived: false, sources: ["local"], pinned: true, sessions: 1, openPulls: 3, openIssues: 2, local: { directory: "/src/app", branch: "main" } },
  { repo: "acme/tools", url: "https://github.com/acme/tools", isPrivate: true, isFork: false, isArchived: false, sources: ["local"], pinned: false, sessions: 0, openPulls: 1, openIssues: 0, local: { directory: "/src/tools", branch: "main" } },
]

export const sessions: SessionEntry[] = [
  { id: "ses_1", title: "Retry uploads", directory: "/work/retry-upload", repo: "acme/app", branch: "retry-upload", status: "running", worktree: true, createdAt: Date.now() - 9e6, updatedAt: Date.now() - 6e5 },
  { id: "ses_2", title: "What does the limiter do?", directory: "/home/m", status: "idle", worktree: false, createdAt: Date.now() - 9e7, updatedAt: Date.now() - 8e6 },
]

export const handlers = {
  status: () => ({ ok: true, user: "mona" }),
  settings: () => ({ searchRoots: [], cloneRoot: "~/Code", branchPrefix: "issue-", sessionAgent: "build", pollSeconds: 60, mergeMethod: "squash", maxAttempts: 5, deleteBranch: true, pinned: [], views: [] }),
  agentMergeJobs: () => ({ jobs: [] }),
  inbox: () => ({ viewer: "mona", reviewRequests: [pulls[1]], pulls, issues, links: { "acme/app#7": pull.link }, fetchedAt: Date.now() }),
  repositories: () => ({ viewer: "mona", repos, accessible: 2, complete: true, fetchedAt: Date.now() }),
  sessions: () => ({ sessions }),
  search: (input: { query: string }) => ({ items: input.query.includes("is:issue") ? issues : input.query.includes("is:closed") ? [summary(2, "First version", { state: "MERGED" } as never)] : pulls }),
  branch: () => ({ directory: "/work/retry-upload" }),
  pull: () => pull,
  issue: () => issue,
  conversation: (input: { kind: string }) => (input.kind === "pull" ? conversation : issueConversation),
  pullCommits: () => ({ commits }),
  pullFiles: () => ({ headSha: "0f5571e", files: [], comments: [] }),
}
