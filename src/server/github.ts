import type {
  BranchPull,
  Check,
  CheckState,
  ChecksSummary,
  DraftComment,
  IssueDetail,
  IssueSummary,
  Item,
  ItemRef,
  Label,
  MergeMethod,
  Person,
  PullDetail,
  PullFile,
  PullFiles,
  PullSummary,
  ReviewComment,
  ReviewDecision,
  ReviewEvent,
  ReviewThread,
  TimelineEntry,
} from "../shared/types"
import { CommandError, gh, graphql, rest, restPages, resolveGh, run } from "./exec"

export function splitRepo(repo: string) {
  const [owner, name] = repo.split("/")
  if (!owner || !name) throw new CommandError(`Invalid repository: ${repo}`, "invalid_repo")
  return { owner, name }
}

/** What every list asks of a pull request. The pull request page asks for the same labels, so the two merge. */
export const PULL_FIELDS = `
  number title url isDraft state updatedAt additions deletions headRefName baseRefName reviewDecision
  author { login avatarUrl(size: 48) }
  contributors: commits(last: 10) { nodes { commit { authors(first: 3) { nodes { name avatarUrl(size: 48) user { login } } } } } }
  repository { nameWithOwner }
  labels(first: 20) { nodes { name color } }
  comments { totalCount }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
`

const ISSUE_FIELDS = `
  number title url state updatedAt
  author { login }
  repository { nameWithOwner }
  labels(first: 10) { nodes { name color } }
  comments { totalCount }
`

const ROLLUP_CONTEXTS = `
  contexts(first: 100) {
    nodes {
      __typename
      ... on CheckRun {
        name status conclusion detailsUrl startedAt completedAt
        checkSuite { workflowRun { databaseId workflow { name } } }
      }
      ... on StatusContext { context state targetUrl description createdAt }
    }
  }
`

type RawPull = {
  number: number
  title: string
  url: string
  isDraft: boolean
  state: "OPEN" | "CLOSED" | "MERGED"
  updatedAt: string
  additions: number
  deletions: number
  headRefName: string
  baseRefName: string
  reviewDecision: ReviewDecision
  author: { login: string; avatarUrl?: string } | null
  repository: { nameWithOwner: string }
  /** Missing from an answer to a query written before lists showed labels. */
  labels?: { nodes: Label[] }
  /** Missing from an answer to a query written before lists showed faces. */
  contributors?: { nodes: Array<{ commit: { authors: { nodes: RawCommitAuthor[] } } }> }
  comments: { totalCount: number }
  commits: { nodes: Array<{ commit: { statusCheckRollup: { state: string } | null } }> }
}

type RawCommitAuthor = { name: string | null; avatarUrl?: string | null; user: { login: string } | null }

type RawIssue = {
  number: number
  title: string
  url: string
  state: "OPEN" | "CLOSED"
  updatedAt: string
  author: { login: string } | null
  repository: { nameWithOwner: string }
  labels: { nodes: Label[] }
  comments: { totalCount: number }
}

type RawContext =
  | {
      __typename: "CheckRun"
      name: string
      status: string
      conclusion: string | null
      detailsUrl: string | null
      startedAt: string | null
      completedAt: string | null
      checkSuite: { workflowRun: { databaseId: number; workflow: { name: string } } | null } | null
    }
  | {
      __typename: "StatusContext"
      context: string
      state: string
      targetUrl: string | null
      description: string | null
      createdAt: string
    }

function rollupState(state: string | null | undefined): CheckState {
  switch (state) {
    case "SUCCESS":
      return "success"
    case "FAILURE":
    case "ERROR":
      return "failure"
    case "PENDING":
    case "EXPECTED":
      return "pending"
    default:
      return "none"
  }
}

export function toPull(raw: RawPull): PullSummary {
  return {
    kind: "pull",
    repo: raw.repository.nameWithOwner,
    number: raw.number,
    title: raw.title,
    url: raw.url,
    author: raw.author?.login ?? "ghost",
    isDraft: raw.isDraft,
    state: raw.state,
    headRef: raw.headRefName,
    baseRef: raw.baseRefName,
    updatedAt: raw.updatedAt,
    checks: rollupState(raw.commits.nodes[0]?.commit.statusCheckRollup?.state),
    reviewDecision: raw.reviewDecision,
    additions: raw.additions,
    deletions: raw.deletions,
    labels: raw.labels?.nodes ?? [],
    contributors: contributorsOf(raw),
    comments: raw.comments.totalCount,
  }
}

/** Who worked on a pull request's branch: its author, then who committed to it, newest commit first, each person once. A
 * GitHub App opens a pull request as `renovate` and commits as `renovate[bot]`; the two are one person. */
function contributorsOf(raw: RawPull): Person[] {
  const people: Person[] = []
  const seen = new Set<string>()
  const add = (login: string | undefined, name: string, avatar: string | null | undefined) => {
    const key = (login ?? name).replace(/\[bot\]$/, "").toLowerCase()
    if (!key || seen.has(key)) return
    seen.add(key)
    people.push({ ...(login ? { login } : {}), name: login ?? name, ...(avatar ? { avatar } : {}) })
  }
  if (raw.author) add(raw.author.login, raw.author.login, raw.author.avatarUrl)
  for (const node of [...(raw.contributors?.nodes ?? [])].reverse())
    for (const author of node.commit.authors.nodes) add(author.user?.login, author.name ?? "", author.avatarUrl)
  return people
}

function toIssue(raw: RawIssue): IssueSummary {
  return {
    kind: "issue",
    repo: raw.repository.nameWithOwner,
    number: raw.number,
    title: raw.title,
    url: raw.url,
    author: raw.author?.login ?? "ghost",
    state: raw.state,
    labels: raw.labels.nodes,
    updatedAt: raw.updatedAt,
    comments: raw.comments.totalCount,
  }
}

function toCheck(raw: RawContext): Check {
  if (raw.__typename === "StatusContext") {
    return {
      name: raw.context,
      state: rollupState(raw.state),
      status: raw.state.toLowerCase(),
      conclusion: raw.state === "PENDING" || raw.state === "EXPECTED" ? null : raw.state.toLowerCase(),
      url: raw.targetUrl ?? undefined,
      startedAt: raw.createdAt,
    }
  }
  const completed = raw.status === "COMPLETED"
  const conclusion = raw.conclusion?.toLowerCase() ?? null
  const state: CheckState = !completed
    ? "pending"
    : conclusion === "success"
      ? "success"
      : conclusion === "neutral" || conclusion === "skipped" || conclusion === "stale"
        ? "neutral"
        : "failure"
  return {
    name: raw.name,
    workflow: raw.checkSuite?.workflowRun?.workflow.name,
    state,
    status: raw.status.toLowerCase(),
    conclusion,
    url: raw.detailsUrl ?? undefined,
    runId: raw.checkSuite?.workflowRun?.databaseId,
    startedAt: raw.startedAt ?? undefined,
    completedAt: raw.completedAt ?? undefined,
  }
}

export function summarize(checks: readonly Check[]): ChecksSummary {
  return {
    passed: checks.filter((check) => check.state === "success").length,
    failed: checks.filter((check) => check.state === "failure").length,
    pending: checks.filter((check) => check.state === "pending").length,
    skipped: checks.filter((check) => check.state === "neutral").length,
    total: checks.length,
  }
}

export function overallState(summary: ChecksSummary): CheckState {
  if (summary.total === 0) return "none"
  if (summary.failed > 0) return "failure"
  if (summary.pending > 0) return "pending"
  return "success"
}

let viewerLogin: string | undefined

export async function viewer() {
  if (viewerLogin) return viewerLogin
  const data = await graphql<{ viewer: { login: string } }>(`query { viewer { login } }`, {})
  viewerLogin = data.viewer.login
  return viewerLogin
}

export async function ghStatus() {
  const path = resolveGh()
  const version = await run(path, ["--version"], { timeout: 15_000 })
  const firstLine = version.stdout.split("\n")[0] ?? ""
  const user = await viewer()
  return { path, version: firstLine.replace(/^gh version\s*/, ""), user }
}

export async function inbox() {
  const query = `
    query Inbox($reviews: String!, $mine: String!, $issues: String!) {
      viewer { login }
      reviews: search(query: $reviews, type: ISSUE, first: 40) { nodes { ... on PullRequest { ${PULL_FIELDS} } } }
      mine: search(query: $mine, type: ISSUE, first: 60) { nodes { ... on PullRequest { ${PULL_FIELDS} } } }
      issues: search(query: $issues, type: ISSUE, first: 60) { nodes { ... on Issue { ${ISSUE_FIELDS} } } }
    }
  `
  const data = await graphql<{
    viewer: { login: string }
    reviews: { nodes: RawPull[] }
    mine: { nodes: RawPull[] }
    issues: { nodes: RawIssue[] }
  }>(query, {
    reviews: "is:open is:pr review-requested:@me archived:false sort:updated-desc",
    mine: "is:open is:pr author:@me archived:false sort:updated-desc",
    issues: "is:open is:issue assignee:@me archived:false sort:updated-desc",
  })
  viewerLogin = data.viewer.login
  return {
    viewer: data.viewer.login,
    reviewRequests: data.reviews.nodes.filter((node) => node?.number).map(toPull),
    pulls: data.mine.nodes.filter((node) => node?.number).map(toPull),
    issues: data.issues.nodes.filter((node) => node?.number).map(toIssue),
  }
}

export async function search(text: string, repo?: string): Promise<Item[]> {
  const query = `
    query Search($q: String!) {
      search(query: $q, type: ISSUE, first: 40) {
        nodes {
          __typename
          ... on PullRequest { ${PULL_FIELDS} }
          ... on Issue { ${ISSUE_FIELDS} }
        }
      }
    }
  `
  const q = [text.trim(), repo ? `repo:${repo}` : "", "archived:false", "sort:updated-desc"].filter(Boolean).join(" ")
  const data = await graphql<{
    search: { nodes: Array<(RawPull & { __typename: "PullRequest" }) | (RawIssue & { __typename: "Issue" })> }
  }>(query, { q })
  return data.search.nodes.flatMap((node): Item[] => {
    if (node.__typename === "PullRequest") return [toPull(node)]
    if (node.__typename === "Issue") return [toIssue(node)]
    return []
  })
}

export async function repository(repo: string) {
  const { owner, name } = splitRepo(repo)
  const query = `
    query Repo($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        defaultBranchRef { name }
        issues(states: OPEN, first: 40, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ${ISSUE_FIELDS} } }
        pullRequests(states: OPEN, first: 40, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ${PULL_FIELDS} } }
      }
    }
  `
  const data = await graphql<{
    repository: {
      defaultBranchRef: { name: string } | null
      issues: { nodes: RawIssue[] }
      pullRequests: { nodes: RawPull[] }
    } | null
  }>(query, { owner, name })
  if (!data.repository) throw new CommandError(`Repository ${repo} not found`, "not_found")
  return {
    defaultBranch: data.repository.defaultBranchRef?.name ?? "main",
    issues: data.repository.issues.nodes.map(toIssue),
    pulls: data.repository.pullRequests.nodes.map(toPull),
  }
}

const defaultBranches = new Map<string, string>()

export async function defaultBranch(repo: string) {
  const cached = defaultBranches.get(repo)
  if (cached) return cached
  const { owner, name } = splitRepo(repo)
  const data = await graphql<{ repository: { defaultBranchRef: { name: string } | null } | null }>(
    `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { defaultBranchRef { name } } }`,
    { owner, name },
  )
  const branch = data.repository?.defaultBranchRef?.name ?? "main"
  defaultBranches.set(repo, branch)
  return branch
}

type RawPullDetail = RawPull & {
  body: string
  headRefOid: string
  mergeable: string
  mergeStateStatus: string
  changedFiles: number
  headRepository: { nameWithOwner: string } | null
  autoMergeRequest: { enabledAt: string } | null
  labels: { nodes: Label[] }
  assignees: { nodes: Array<{ login: string }> }
  reviewRequests: { nodes: Array<{ requestedReviewer: { login?: string; name?: string } | null }> }
  latestReviews: { nodes: Array<{ author: { login: string } | null; state: string }> }
  allCommits: {
    totalCount: number
    nodes: Array<{ commit: { oid: string; statusCheckRollup: { state: string; contexts: { nodes: RawContext[] } } | null } }>
  }
  timelineComments: { nodes: Array<{ id: string; author: { login: string } | null; body: string; createdAt: string; url: string }> }
  reviews: {
    nodes: Array<{ id: string; author: { login: string } | null; body: string; state: string; submittedAt: string | null; url: string }>
  }
  reviewThreads: {
    nodes: Array<{
      id: string
      isResolved: boolean
      isOutdated: boolean
      path: string
      line: number | null
      comments: {
        nodes: Array<{ databaseId: number; body: string; author: { login: string } | null; createdAt: string; url: string }>
      }
    }>
  }
}

export async function pullDetail(ref: ItemRef): Promise<PullDetail> {
  const { owner, name } = splitRepo(ref.repo)
  const query = `
    query Pull($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed viewerPermission
        pullRequest(number: $number) {
          ${PULL_FIELDS}
          body headRefOid mergeable mergeStateStatus changedFiles
          headRepository { nameWithOwner }
          autoMergeRequest { enabledAt }
          assignees(first: 10) { nodes { login } }
          reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } ... on Team { name } } } }
          latestReviews(first: 20) { nodes { author { login } state } }
          allCommits: commits(last: 1) {
            totalCount
            nodes { commit { oid statusCheckRollup { state ${ROLLUP_CONTEXTS} } } }
          }
          timelineComments: comments(last: 50) { nodes { id author { login } body createdAt url } }
          reviews(last: 40) { nodes { id author { login } body state submittedAt url } }
          reviewThreads(first: 100) {
            nodes {
              id isResolved isOutdated path line
              comments(first: 20) { nodes { databaseId body author { login } createdAt url } }
            }
          }
        }
      }
    }
  `
  const data = await graphql<{
    repository: {
      mergeCommitAllowed: boolean
      squashMergeAllowed: boolean
      rebaseMergeAllowed: boolean
      viewerPermission: string | null
      pullRequest: RawPullDetail | null
    } | null
  }>(query, { owner, name, number: ref.number })
  const pull = data.repository?.pullRequest
  if (!data.repository || !pull) throw new CommandError(`Pull request ${ref.repo}#${ref.number} not found`, "not_found")
  const head = pull.allCommits.nodes[0]?.commit
  const checkRuns = (head?.statusCheckRollup?.contexts.nodes ?? []).filter(Boolean).map(toCheck)
  const checksSummary = summarize(checkRuns)
  const timeline: TimelineEntry[] = [
    ...pull.timelineComments.nodes.map((comment) => ({
      id: comment.id,
      type: "comment" as const,
      author: comment.author?.login ?? "ghost",
      body: comment.body,
      createdAt: comment.createdAt,
      url: comment.url,
    })),
    ...pull.reviews.nodes
      .filter((review) => review.body.trim() || review.state !== "COMMENTED")
      .map((review) => ({
        id: review.id,
        type: "review" as const,
        author: review.author?.login ?? "ghost",
        body: review.body,
        createdAt: review.submittedAt ?? "",
        url: review.url,
        state: review.state,
      })),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const threads: ReviewThread[] = pull.reviewThreads.nodes.map((thread) => ({
    id: thread.id,
    path: thread.path,
    line: thread.line,
    isResolved: thread.isResolved,
    isOutdated: thread.isOutdated,
    comments: thread.comments.nodes.map((comment) => ({
      id: comment.databaseId,
      author: comment.author?.login ?? "ghost",
      body: comment.body,
      createdAt: comment.createdAt,
      url: comment.url,
    })),
  }))
  const requested = pull.reviewRequests.nodes
    .map((request) => request.requestedReviewer?.login ?? request.requestedReviewer?.name)
    .filter((login): login is string => !!login)
    .map((login) => ({ login, state: "REQUESTED" }))
  const reviewed = pull.latestReviews.nodes.map((review) => ({ login: review.author?.login ?? "ghost", state: review.state }))
  return {
    ...toPull(pull),
    checks: checkRuns.length ? overallStateOf(checkRuns) : rollupState(head?.statusCheckRollup?.state),
    body: pull.body,
    headSha: pull.headRefOid,
    headRepo: pull.headRepository?.nameWithOwner ?? null,
    mergeable: pull.mergeable,
    mergeStateStatus: pull.mergeStateStatus,
    labels: pull.labels.nodes,
    assignees: pull.assignees.nodes.map((assignee) => assignee.login),
    reviewers: [...reviewed, ...requested.filter((request) => !reviewed.some((review) => review.login === request.login))],
    changedFiles: pull.changedFiles,
    commits: pull.allCommits.totalCount,
    checkRuns,
    checksSummary,
    timeline,
    threads,
    mergeMethods: {
      merge: data.repository.mergeCommitAllowed,
      squash: data.repository.squashMergeAllowed,
      rebase: data.repository.rebaseMergeAllowed,
    },
    autoMerge: !!pull.autoMergeRequest,
    viewerCanMerge: ["ADMIN", "MAINTAIN", "WRITE"].includes(data.repository.viewerPermission ?? ""),
  }
}

function overallStateOf(checks: readonly Check[]) {
  return overallState(summarize(checks))
}

type RawFile = {
  filename: string
  previous_filename?: string
  status: string
  additions: number
  deletions: number
  patch?: string
}

type RawReviewComment = {
  id: number
  path: string
  line: number | null
  original_line: number | null
  side: "LEFT" | "RIGHT" | null
  body: string
  user: { login: string } | null
  created_at: string
  html_url: string
  in_reply_to_id?: number
  position: number | null
}

export async function pullFiles(ref: ItemRef): Promise<PullFiles> {
  const base = `repos/${ref.repo}/pulls/${ref.number}`
  const [pull, files, comments] = await Promise.all([
    rest<{ head: { sha: string } }>("GET", base),
    restPages<RawFile>(`${base}/files?per_page=100`),
    restPages<RawReviewComment>(`${base}/comments?per_page=100`),
  ])
  return {
    headSha: pull.head.sha,
    files: files.map(
      (file): PullFile => ({
        path: file.filename,
        previousPath: file.previous_filename,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
        patch: file.patch,
      }),
    ),
    comments: comments.map(
      (comment): ReviewComment => ({
        id: comment.id,
        path: comment.path,
        line: comment.line ?? comment.original_line,
        side: comment.side ?? "RIGHT",
        body: comment.body,
        author: comment.user?.login ?? "ghost",
        createdAt: comment.created_at,
        url: comment.html_url,
        inReplyTo: comment.in_reply_to_id,
        outdated: comment.position === null,
      }),
    ),
  }
}

export async function issueDetail(ref: ItemRef): Promise<IssueDetail> {
  const { owner, name } = splitRepo(ref.repo)
  const query = `
    query Issue($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) {
          ${ISSUE_FIELDS}
          body
          assignees(first: 10) { nodes { login } }
          timelineComments: comments(last: 40) { nodes { id author { login } body createdAt url } }
        }
      }
    }
  `
  const data = await graphql<{
    repository: {
      issue:
        | (RawIssue & {
            body: string
            assignees: { nodes: Array<{ login: string }> }
            timelineComments: {
              nodes: Array<{ id: string; author: { login: string } | null; body: string; createdAt: string; url: string }>
            }
          })
        | null
    } | null
  }>(query, { owner, name, number: ref.number })
  const issue = data.repository?.issue
  if (!issue) throw new CommandError(`Issue ${ref.repo}#${ref.number} not found`, "not_found")
  return {
    ...toIssue(issue),
    body: issue.body,
    assignees: issue.assignees.nodes.map((assignee) => assignee.login),
    timeline: issue.timelineComments.nodes.map((comment) => ({
      id: comment.id,
      type: "comment",
      author: comment.author?.login ?? "ghost",
      body: comment.body,
      createdAt: comment.createdAt,
      url: comment.url,
    })),
  }
}

/** The open pull request whose head is `branch`, searched in each candidate base repository. */
export type Head = { repo: string; branch: string }

type RawBranchPull = {
  number: number
  title: string
  url: string
  state: "OPEN" | "CLOSED" | "MERGED"
  isDraft: boolean
  author: { login: string } | null
  headRepositoryOwner: { login: string } | null
  commits: { nodes: Array<{ commit: { statusCheckRollup: { state: string } | null } }> }
}

/** The branches to look up, grouped by repository, each once, in the order first asked. */
function groupHeads(heads: readonly Head[]) {
  const groups = new Map<string, string[]>()
  for (const head of heads) {
    const branches = groups.get(head.repo) ?? []
    if (!branches.includes(head.branch)) branches.push(head.branch)
    groups.set(head.repo, branches)
  }
  return [...groups]
}

/**
 * One GraphQL query for the newest pull request of every branch: `r<i>` is a repository, `b<i>_<j>` one of its
 * branches. Names travel as variables, so a branch name can hold any character.
 */
export function branchPullsQuery(heads: readonly Head[]) {
  const variables: Record<string, string> = {}
  const declarations: string[] = []
  const repos = groupHeads(heads).map(([repo, branches], i) => {
    const { owner, name } = splitRepo(repo)
    variables[`o${i}`] = owner
    variables[`n${i}`] = name
    declarations.push(`$o${i}: String!`, `$n${i}: String!`)
    const pulls = branches.map((branch, j) => {
      variables[`h${i}_${j}`] = branch
      declarations.push(`$h${i}_${j}: String!`)
      return `b${i}_${j}: pullRequests(headRefName: $h${i}_${j}, first: 5, orderBy: { field: CREATED_AT, direction: DESC }) {
        nodes { number title url state isDraft author { login } headRepositoryOwner { login }
          commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }
      }`
    })
    return `r${i}: repository(owner: $o${i}, name: $n${i}) { ${pulls.join("\n")} }`
  })
  const query = `query(${declarations.join(", ")}) { viewer { login } ${repos.join("\n")} }`
  return { query, variables }
}

/**
 * The answer to `branchPullsQuery`, by `repo\nbranch`. A branch name is not unique across forks, so a pull request
 * from the repository itself or from your own fork wins over one from someone else's fork.
 */
export function toBranchPulls(data: Record<string, unknown>, heads: readonly Head[]): Record<string, BranchPull> {
  const viewer = (data.viewer as { login?: string } | undefined)?.login
  const found: Record<string, BranchPull> = {}
  groupHeads(heads).forEach(([repo, branches], i) => {
    const owner = repo.split("/")[0]
    const repository = data[`r${i}`] as Record<string, { nodes: RawBranchPull[] } | null> | null | undefined
    if (!repository) return
    branches.forEach((branch, j) => {
      const nodes = repository[`b${i}_${j}`]?.nodes ?? []
      const ours = (pull: RawBranchPull) => {
        const head = pull.headRepositoryOwner?.login
        return !head || head === owner || head === viewer
      }
      const pull = nodes.find(ours) ?? nodes[0]
      if (!pull) return
      found[`${repo}\n${branch}`] = {
        repo,
        number: pull.number,
        title: pull.title,
        url: pull.url,
        state: pull.state,
        isDraft: pull.isDraft,
        checks: rollupState(pull.commits.nodes[0]?.commit.statusCheckRollup?.state),
      }
    })
  })
  return found
}

/** The newest pull request of each branch, in any state. */
export async function branchPulls(heads: readonly Head[]): Promise<Record<string, BranchPull>> {
  if (!heads.length) return {}
  const { query, variables } = branchPullsQuery(heads)
  return toBranchPulls(await graphql<Record<string, unknown>>(query, variables), heads)
}

export async function pullForBranch(candidates: readonly string[], branch: string, headOwners: readonly string[]) {
  const query = `
    query BranchPull($owner: String!, $name: String!, $branch: String!) {
      repository(owner: $owner, name: $name) {
        pullRequests(headRefName: $branch, states: OPEN, first: 10, orderBy: { field: UPDATED_AT, direction: DESC }) {
          nodes {
            ${PULL_FIELDS}
            mergeable mergeStateStatus
            headRepositoryOwner { login }
            allCommits: commits(last: 1) { nodes { commit { statusCheckRollup { state ${ROLLUP_CONTEXTS} } } } }
          }
        }
      }
    }
  `
  for (const repo of candidates) {
    const { owner, name } = splitRepo(repo)
    const data = await graphql<{
      repository: {
        pullRequests: {
          nodes: Array<
            RawPull & {
              mergeable: string
              mergeStateStatus: string
              headRepositoryOwner: { login: string } | null
              allCommits: { nodes: Array<{ commit: { statusCheckRollup: { state: string; contexts: { nodes: RawContext[] } } | null } }> }
            }
          >
        }
      } | null
    }>(query, { owner, name, branch }).catch(() => undefined)
    const nodes = data?.repository?.pullRequests.nodes ?? []
    const match =
      nodes.find((node) => node.headRepositoryOwner && headOwners.includes(node.headRepositoryOwner.login)) ?? nodes[0]
    if (!match) continue
    const checks = (match.allCommits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? []).filter(Boolean).map(toCheck)
    const checksSummary = summarize(checks)
    return {
      ...toPull(match),
      checks: checks.length ? overallState(checksSummary) : toPull(match).checks,
      checksSummary,
      mergeable: match.mergeable,
      mergeStateStatus: match.mergeStateStatus,
    }
  }
  return undefined
}

export async function submitReview(ref: ItemRef, event: ReviewEvent, body: string, comments: readonly DraftComment[]) {
  const pull = await rest<{ head: { sha: string } }>("GET", `repos/${ref.repo}/pulls/${ref.number}`)
  const review = await rest<{ html_url: string }>("POST", `repos/${ref.repo}/pulls/${ref.number}/reviews`, {
    commit_id: pull.head.sha,
    event,
    body: body || undefined,
    comments: comments.map((comment) => ({ path: comment.path, line: comment.line, side: comment.side, body: comment.body })),
  })
  return { url: review.html_url }
}

export async function addComment(ref: ItemRef, body: string) {
  const comment = await rest<{ html_url: string }>("POST", `repos/${ref.repo}/issues/${ref.number}/comments`, { body })
  return { url: comment.html_url }
}

export async function mergePull(ref: ItemRef, method: MergeMethod, options: { deleteBranch?: boolean; auto?: boolean } = {}) {
  if (options.auto) {
    const args = ["pr", "merge", String(ref.number), "--repo", ref.repo, `--${method}`, "--auto"]
    if (options.deleteBranch) args.push("--delete-branch")
    await gh(args, { timeout: 60_000 })
    return { merged: false, message: `Auto-merge enabled: GitHub merges #${ref.number} when its requirements pass.` }
  }
  const pull = await rest<{ head: { sha: string; ref: string; repo: { full_name: string } | null } }>(
    "GET",
    `repos/${ref.repo}/pulls/${ref.number}`,
  )
  const result = await rest<{ merged: boolean; message: string }>("PUT", `repos/${ref.repo}/pulls/${ref.number}/merge`, {
    merge_method: method,
    sha: pull.head.sha,
  })
  if (result.merged && options.deleteBranch && pull.head.repo?.full_name === ref.repo) {
    await rest("DELETE", `repos/${ref.repo}/git/refs/heads/${encodeURIComponent(pull.head.ref)}`).catch(() => undefined)
  }
  return { merged: result.merged, message: result.message }
}

export async function updateBranch(ref: ItemRef) {
  await rest("PUT", `repos/${ref.repo}/pulls/${ref.number}/update-branch`, {})
}

const LOG_NOISE =
  /\[command\]\/usr\/bin\/git (config|submodule)|Removing (SSH|HTTP)|includeif\.gitdir|^Entering '|Post job cleanup|Cleaning up orphan|Temporarily overriding HOME|Adding repository directory|Deleting the contents of|^git version|Evaluate and set job outputs|Complete job name/i
const LOG_ERROR = [
  /##\[error\]/,
  /Process completed with exit code [1-9]/,
  /^(?:\S+\s)?(?:Error|ERROR|error)(?:\[[^\]]*\])?:\s/,
  /\berror TS\d+:/,
  /^E\s{2,}\S/,
  /^(?:FAILED|FAIL)\b/,
  /^npm ERR!/,
  /Traceback \(most recent call last\)/,
  /^panic:/,
  /\bAssertionError\b/,
  /^\s*[✗✖]\s/,
  /^Error executing\b/,
]

/** The lines of a failed job's log worth showing the agent: windows before error markers, without runner noise. */
export function relevantLogLines(text: string, limit = 140) {
  const lines = text
    .split("\n")
    .map((line) => {
      const [, step, ...rest] = line.split("\t")
      const message = rest.length ? rest.join("\t") : line
      const clean = message
        .replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s?/, "")
        .replace(/\u001b\[[0-9;]*m/g, "")
        .replace(/\^\[\[[0-9;]*m/g, "")
      return step && step !== "UNKNOWN STEP" && rest.length ? `[${step}] ${clean}` : clean
    })
    .filter((line) => line.trim() && !LOG_NOISE.test(line))
  const hits = lines.flatMap((line, index) => (LOG_ERROR.some((pattern) => pattern.test(line.replace(/^\[[^\]]*\] /, ""))) ? [index] : []))
  if (!hits.length) return lines.slice(-limit).join("\n")
  const keep = new Set<number>()
  for (const hit of hits.slice(-8)) for (let index = hit - 20; index <= hit + 3; index++) if (index >= 0 && index < lines.length) keep.add(index)
  const sorted = [...keep].sort((a, b) => a - b).slice(-limit)
  return sorted.map((index, position) => (position > 0 && index - sorted[position - 1] > 1 ? `…\n${lines[index]}` : lines[index])).join("\n")
}

/** The failed log lines of a pull request's failing GitHub Actions runs, trimmed to fit a prompt. */
export async function failedLogs(repo: string, checks: readonly Check[], budget = 14_000) {
  const runs = [...new Set(checks.filter((check) => check.state === "failure" && check.runId).map((check) => check.runId!))]
  const sections: string[] = []
  let remaining = budget
  for (const runId of runs.slice(0, 4)) {
    if (remaining <= 500) break
    const result = await run(resolveGh(), ["run", "view", String(runId), "--repo", repo, "--log-failed"], {
      timeout: 90_000,
    }).catch(() => undefined)
    const text = result?.code === 0 ? result.stdout : ""
    if (!text.trim()) continue
    const excerpt = relevantLogLines(text)
    const section = `### Run ${runId}\n\`\`\`\n${excerpt.slice(-Math.min(remaining, 7_000))}\n\`\`\``
    sections.push(section)
    remaining -= section.length
  }
  return sections.join("\n\n")
}
