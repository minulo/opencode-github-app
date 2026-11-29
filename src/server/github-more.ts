import { existsSync } from "node:fs"
import type { GitHubNotification, IssueAction, Item, ItemRef, PullAction, RepoEntry, RepoSource } from "../shared/types"
import type { Lookup } from "./catalog"
import { chooseCheckout } from "./checkouts"
import { CommandError, gh, graphql, rest } from "./exec"
import { pullDetail, search, splitRepo } from "./github"
import { canonicalRoots, currentBranch, repoOf, scanCached } from "./repos"

const REPO_FIELDS = `
  nameWithOwner description isPrivate isFork isArchived pushedAt url viewerPermission
  defaultBranchRef { name }
  issues(states: OPEN) { totalCount }
  pullRequests(states: OPEN) { totalCount }
`

type RawRepo = {
  nameWithOwner: string
  description: string | null
  isPrivate: boolean
  isFork: boolean
  isArchived: boolean
  pushedAt: string | null
  url: string
  viewerPermission: string | null
  defaultBranchRef: { name: string } | null
  issues: { totalCount: number }
  pullRequests: { totalCount: number }
}

function toRepo(raw: RawRepo, source: RepoSource): RepoEntry {
  return {
    repo: raw.nameWithOwner,
    url: raw.url,
    description: raw.description ?? undefined,
    isPrivate: raw.isPrivate,
    isFork: raw.isFork,
    isArchived: raw.isArchived,
    pushedAt: raw.pushedAt ?? undefined,
    defaultBranch: raw.defaultBranchRef?.name,
    permission: raw.viewerPermission ?? undefined,
    openIssues: raw.issues.totalCount,
    openPulls: raw.pullRequests.totalCount,
    sources: [source],
    pinned: false,
    sessions: 0,
  }
}

/** Your own repositories and the ones you contribute to, most recently pushed first. */
export async function remoteRepos() {
  const data = await graphql<{
    viewer: {
      login: string
      owned: { nodes: RawRepo[] }
      accessible: { totalCount: number }
      contributed: { nodes: RawRepo[] }
    }
  }>(
    `query Repos {
      viewer {
        login
        owned: repositories(first: 50, ownerAffiliations: [OWNER], orderBy: { field: PUSHED_AT, direction: DESC }) { nodes { ${REPO_FIELDS} } }
        accessible: repositories(first: 1, affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER], ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER]) { totalCount }
        contributed: repositoriesContributedTo(first: 100, includeUserRepositories: false, contributionTypes: [COMMIT, PULL_REQUEST, PULL_REQUEST_REVIEW, ISSUE], orderBy: { field: PUSHED_AT, direction: DESC }) { nodes { ${REPO_FIELDS} } }
      }
    }`,
    {},
  )
  return {
    viewer: data.viewer.login,
    accessible: data.viewer.accessible.totalCount,
    repos: [
      ...data.viewer.owned.nodes.map((raw) => toRepo(raw, "owned")),
      ...data.viewer.contributed.nodes.map((raw) => toRepo(raw, "contributed")),
    ],
  }
}

/** Every repository you can access, in pages of 100. */
export async function accessibleRepos(limit = 1_000) {
  const repos: RepoEntry[] = []
  let after: string | null = null
  while (repos.length < limit) {
    const data: {
      viewer: { repositories: { nodes: RawRepo[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }
    } = await graphql(
      `query All($after: String) {
        viewer {
          repositories(first: 100, after: $after, affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER], ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER], orderBy: { field: PUSHED_AT, direction: DESC }) {
            nodes { ${REPO_FIELDS} }
            pageInfo { hasNextPage endCursor }
          }
        }
      }`,
      { after },
    )
    repos.push(...data.viewer.repositories.nodes.map((raw) => toRepo(raw, "member")))
    if (!data.viewer.repositories.pageInfo.hasNextPage) break
    after = data.viewer.repositories.pageInfo.endCursor
  }
  return repos
}

/**
 * Metadata of named repositories, 40 per query, each with the name it was asked for: GitHub answers an old name with
 * the renamed repository. Missing or inaccessible repositories are left out.
 */
export async function reposMeta(names: readonly string[], source: RepoSource) {
  const lookups: Lookup[] = []
  for (let start = 0; start < names.length; start += 40) {
    const batch = names.slice(start, start + 40)
    const fields = batch
      .map((name, index) => {
        const { owner, name: repo } = splitRepo(name)
        return `r${index}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) { ${REPO_FIELDS} }`
      })
      .join("\n")
    const data = await graphql<Record<string, RawRepo | null>>(`query Meta { ${fields} }`, {}).catch(() => ({}) as Record<string, RawRepo | null>)
    batch.forEach((requested, index) => {
      const raw = data[`r${index}`]
      if (raw) lookups.push({ requested, entry: toRepo(raw, source) })
    })
  }
  return lookups
}

export async function searchRepos(query: string) {
  const data = await graphql<{ search: { nodes: Array<RawRepo | Record<string, never>> } }>(
    `query SearchRepos($q: String!) { search(query: $q, type: REPOSITORY, first: 25) { nodes { ... on Repository { ${REPO_FIELDS} } } } }`,
    { q: `${query.trim()} fork:true sort:updated-desc` },
  )
  return data.search.nodes.filter((node): node is RawRepo => "nameWithOwner" in node).map((raw) => toRepo(raw, "search"))
}

/**
 * The checkout of each repository on this machine, by `owner/name`: from the search roots, the checkouts used before,
 * and the current project. A repository cloned more than once keeps the one `chooseCheckout` picks.
 */
export async function localCheckouts(
  roots: readonly string[],
  extra: readonly (string | undefined)[] = [],
  remembered: ReadonlyMap<string, string> = new Map(),
) {
  const found = new Map<string, string>()
  const scanned = scanCached(roots)
  const bases = canonicalRoots(roots)
  for (const repo of new Set([...scanned.keys(), ...remembered.keys()])) {
    const before = remembered.get(repo)
    const directory = chooseCheckout(
      (scanned.get(repo) ?? []).filter((candidate) => existsSync(candidate)),
      before && existsSync(before) ? before : undefined,
      bases,
    )
    if (directory) found.set(repo, directory)
  }
  for (const directory of extra) {
    if (!directory || !existsSync(directory)) continue
    const context = await repoOf(directory).catch(() => undefined)
    for (const repo of context?.candidates ?? []) if (!found.has(repo)) found.set(repo, directory)
  }
  return found
}

/** The current branch of each checkout, read in parallel. */
export async function checkoutBranches(checkouts: ReadonlyMap<string, string>) {
  const branches = new Map<string, string | undefined>()
  await Promise.all(
    [...checkouts].slice(0, 60).map(async ([repo, directory]) => {
      branches.set(repo, await currentBranch(directory).catch(() => undefined))
    }),
  )
  return branches
}

export async function branches(repo: string) {
  const { owner, name } = splitRepo(repo)
  const data = await graphql<{
    repository: { defaultBranchRef: { name: string } | null; refs: { nodes: Array<{ name: string }> } } | null
  }>(
    `query Branches($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        defaultBranchRef { name }
        refs(refPrefix: "refs/heads/", first: 100, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) { nodes { name } }
      }
    }`,
    { owner, name },
  )
  if (!data.repository) throw new CommandError(`Repository ${repo} not found`, "not_found")
  const fallback = data.repository.defaultBranchRef?.name ?? "main"
  return { default: fallback, branches: [fallback, ...data.repository.refs.nodes.map((ref) => ref.name).filter((ref) => ref !== fallback)] }
}

/** Pull requests or issues matching a GitHub search, such as a saved view. */
export async function queryItems(query: string, kind: "pull" | "issue"): Promise<Item[]> {
  const qualifier = kind === "pull" ? "is:pr" : "is:issue"
  const text = /\bis:(pr|pull-request|issue)\b/.test(query) ? query : `${qualifier} ${query}`
  const items = await search(/\bsort:/.test(text) ? text : `${text} sort:updated-desc`)
  return items.filter((item) => item.kind === kind)
}

export async function pullAction(ref: ItemRef, action: PullAction, reviewers: readonly string[] = []) {
  const base = ["--repo", ref.repo]
  const number = String(ref.number)
  switch (action) {
    case "ready":
      await gh(["pr", "ready", number, ...base])
      return "Marked ready for review"
    case "draft":
      await gh(["pr", "ready", number, "--undo", ...base])
      return "Converted to draft"
    case "close":
      await gh(["pr", "close", number, ...base])
      return "Closed"
    case "reopen":
      await gh(["pr", "reopen", number, ...base])
      return "Reopened"
    case "update-branch":
      await rest("PUT", `repos/${ref.repo}/pulls/${ref.number}/update-branch`, {})
      return "Updating the branch with the base branch"
    case "copilot-review":
      await gh(["pr", "edit", number, ...base, "--add-reviewer", "@copilot"])
      return "Requested a review from Copilot"
    case "add-reviewers": {
      const logins = reviewers.map((login) => login.trim().replace(/^@/, "")).filter(Boolean)
      if (!logins.length) throw new CommandError("Name at least one reviewer", "invalid")
      await gh(["pr", "edit", number, ...base, "--add-reviewer", logins.join(",")])
      return `Requested reviews from ${logins.map((login) => `@${login}`).join(", ")}`
    }
    case "rerun-failed": {
      const pull = await pullDetail(ref)
      const runs = [...new Set(pull.checkRuns.filter((check) => check.state === "failure" && check.runId).map((check) => check.runId!))]
      if (!runs.length) throw new CommandError("No failed GitHub Actions runs to re-run", "invalid")
      for (const runId of runs) await gh(["run", "rerun", String(runId), "--failed", ...base])
      return `Re-running ${runs.length} failed workflow run${runs.length === 1 ? "" : "s"}`
    }
  }
}

export async function issueAction(ref: ItemRef, action: IssueAction) {
  const base = ["--repo", ref.repo]
  const number = String(ref.number)
  switch (action) {
    case "close":
      await gh(["issue", "close", number, ...base])
      return "Closed"
    case "reopen":
      await gh(["issue", "reopen", number, ...base])
      return "Reopened"
    case "assign-me":
      await gh(["issue", "edit", number, ...base, "--add-assignee", "@me"])
      return "Assigned to you"
    case "assign-copilot":
      await gh(["issue", "edit", number, ...base, "--add-assignee", "@copilot"])
      return "Assigned to Copilot: it works on it in the cloud and opens a pull request"
  }
}

export async function createIssue(repo: string, title: string, body: string, labels: readonly string[] = []) {
  if (!title.trim()) throw new CommandError("The issue needs a title", "invalid")
  const created = await rest<{ number: number; html_url: string }>("POST", `repos/${repo}/issues`, {
    title: title.trim(),
    body,
    labels: labels.length ? labels : undefined,
  })
  return { repo, number: created.number, url: created.html_url }
}

export async function resolveThread(threadId: string, resolve: boolean) {
  const mutation = resolve ? "resolveReviewThread" : "unresolveReviewThread"
  await graphql(`mutation Thread($id: ID!) { ${mutation}(input: { threadId: $id }) { thread { id isResolved } } }`, { id: threadId })
}

export async function replyToComment(ref: ItemRef, commentId: number, body: string) {
  if (!body.trim()) throw new CommandError("The reply is empty", "invalid")
  const reply = await rest<{ html_url: string }>("POST", `repos/${ref.repo}/pulls/${ref.number}/comments/${commentId}/replies`, { body })
  return { url: reply.html_url }
}

type RawNotification = {
  id: string
  reason: string
  unread: boolean
  updated_at: string
  subject: { title: string; url: string | null; type: string }
  repository: { full_name: string; html_url: string }
}

function notificationKind(type: string): GitHubNotification["kind"] {
  switch (type) {
    case "PullRequest":
      return "pull"
    case "Issue":
      return "issue"
    case "Release":
      return "release"
    case "Discussion":
      return "discussion"
    case "CheckSuite":
      return "checks"
    case "Commit":
      return "commit"
    default:
      return "other"
  }
}

export async function notifications(all = false): Promise<GitHubNotification[]> {
  const raw = await rest<RawNotification[]>("GET", `notifications?per_page=50&all=${all}`)
  return raw.map((item) => {
    const kind = notificationKind(item.subject.type)
    const number = Number(item.subject.url?.match(/\/(?:pulls|issues)\/(\d+)$/)?.[1]) || undefined
    const url =
      kind === "pull" && number
        ? `${item.repository.html_url}/pull/${number}`
        : kind === "issue" && number
          ? `${item.repository.html_url}/issues/${number}`
          : kind === "checks"
            ? `${item.repository.html_url}/actions`
            : item.repository.html_url
    return {
      id: item.id,
      reason: item.reason,
      unread: item.unread,
      updatedAt: item.updated_at,
      repo: item.repository.full_name,
      title: item.subject.title,
      kind,
      number,
      url,
    }
  })
}

export async function markRead(id?: string) {
  if (id) await rest("PATCH", `notifications/threads/${id}`)
  else await rest("PUT", "notifications", { read: true })
}

/** Your GitHub activity since a time, as Markdown for a standup prompt. */
export async function activitySince(since: Date) {
  const day = since.toISOString().slice(0, 10)
  const sections: Array<[string, string]> = [
    ["Pull requests merged", `is:pr author:@me is:merged merged:>=${day}`],
    ["Pull requests opened", `is:pr author:@me created:>=${day}`],
    ["Pull requests updated", `is:pr author:@me is:open updated:>=${day}`],
    ["Reviews", `is:pr reviewed-by:@me -author:@me updated:>=${day}`],
    ["Issues", `is:issue involves:@me updated:>=${day}`],
  ]
  const results = await Promise.all(sections.map(([, query]) => search(query).catch(() => [] as Item[])))
  const listed = new Set<string>()
  return sections
    .map(([title], index) => {
      const lines = results[index]
        .filter((item) => {
          const key = `${item.repo}#${item.number}`
          if (title === "Pull requests updated" && listed.has(key)) return false
          listed.add(key)
          return true
        })
        .slice(0, 15)
        .map((item) => `- ${item.repo}#${item.number}: ${item.title}${item.kind === "pull" && item.isDraft ? " (draft)" : ""}`)
      return lines.length ? `### ${title}\n${lines.join("\n")}` : ""
    })
    .filter(Boolean)
    .join("\n\n")
}
