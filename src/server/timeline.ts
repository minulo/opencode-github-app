import type { Conversation, ItemRef, PullCommit, TimelineItem } from "../shared/types"
import { restPages } from "./exec"

type Account = { login?: string } | null | undefined

/** One entry of GitHub's timeline API. Every field depends on the kind of event, so each is read with care. */
type Raw = {
  event?: string
  id?: number
  node_id?: string
  actor?: Account
  user?: Account
  created_at?: string
  submitted_at?: string | null
  html_url?: string
  body?: string | null
  state?: string
  sha?: string
  message?: string
  author?: { name?: string; date?: string }
  committer?: { name?: string; date?: string }
  requested_reviewer?: Account
  requested_team?: { name?: string } | null
  rename?: { from?: string; to?: string }
  label?: { name?: string }
  assignee?: Account
  source?: {
    issue?: {
      number?: number
      title?: string
      pull_request?: unknown
      repository?: { full_name?: string }
    }
  }
}

const login = (account: Account) => account?.login ?? "ghost"

/** What the actor of an event did, to read after their name. Undefined for events the panel doesn't show. */
function sentence(raw: Raw): string | undefined {
  switch (raw.event) {
    case "merged":
      return "merged this"
    case "closed":
      return "closed this"
    case "reopened":
      return "reopened this"
    case "head_ref_force_pushed":
      return "force-pushed the branch"
    case "head_ref_deleted":
      return "deleted the branch"
    case "head_ref_restored":
      return "restored the branch"
    case "base_ref_changed":
      return "changed the base branch"
    case "ready_for_review":
      return "marked this as ready for review"
    case "convert_to_draft":
      return "marked this as a draft"
    case "auto_merge_enabled":
      return "enabled auto-merge"
    case "auto_merge_disabled":
      return "disabled auto-merge"
    case "review_dismissed":
      return "dismissed a review"
    case "review_requested":
    case "review_request_removed": {
      const who = raw.requested_reviewer?.login ? `@${raw.requested_reviewer.login}` : raw.requested_team?.name
      if (!who) return undefined
      return raw.event === "review_requested" ? `requested a review from ${who}` : `removed the review request for ${who}`
    }
    case "renamed":
      return raw.rename?.from && raw.rename.to ? `changed the title from “${raw.rename.from}” to “${raw.rename.to}”` : undefined
    case "labeled":
      return raw.label?.name ? `added the ${raw.label.name} label` : undefined
    case "unlabeled":
      return raw.label?.name ? `removed the ${raw.label.name} label` : undefined
    case "assigned":
      if (!raw.assignee?.login) return undefined
      return raw.assignee.login === raw.actor?.login ? "self-assigned this" : `assigned @${raw.assignee.login}`
    case "unassigned":
      return raw.assignee?.login ? `unassigned @${raw.assignee.login}` : undefined
    default:
      return undefined
  }
}

function item(raw: Raw): TimelineItem | undefined {
  if (raw.event === "committed") {
    if (!raw.sha) return undefined
    return {
      kind: "commit",
      id: raw.sha,
      sha: raw.sha,
      message: (raw.message ?? "").split("\n")[0],
      author: raw.author?.name ?? "ghost",
      createdAt: raw.committer?.date ?? raw.author?.date ?? "",
      url: raw.html_url,
    }
  }
  if (raw.event === "commented") {
    return {
      kind: "comment",
      id: raw.node_id ?? String(raw.id),
      author: login(raw.user ?? raw.actor),
      body: raw.body ?? "",
      createdAt: raw.created_at ?? "",
      url: raw.html_url,
    }
  }
  if (raw.event === "reviewed") {
    // A review someone started and has not submitted is only theirs to see.
    if (!raw.submitted_at || raw.state === "pending") return undefined
    return {
      kind: "review",
      id: raw.node_id ?? String(raw.id),
      reviewId: raw.id,
      author: login(raw.user),
      body: raw.body ?? "",
      state: (raw.state ?? "commented").toUpperCase(),
      createdAt: raw.submitted_at,
      url: raw.html_url,
    }
  }
  if (raw.event === "cross-referenced") {
    const issue = raw.source?.issue
    const repo = issue?.repository?.full_name
    if (!issue?.number || !repo) return undefined
    return {
      kind: "event",
      id: `cross-referenced:${repo}#${issue.number}:${raw.created_at ?? ""}`,
      event: raw.event,
      actor: login(raw.actor),
      text: "mentioned this in",
      createdAt: raw.created_at ?? "",
      source: { kind: issue.pull_request ? "pull" : "issue", repo, number: issue.number, title: issue.title ?? "" },
    }
  }
  const text = sentence(raw)
  if (!text || !raw.event) return undefined
  return {
    kind: "event",
    id: raw.node_id ?? `${raw.event}:${raw.id ?? raw.created_at ?? ""}`,
    event: raw.event,
    actor: login(raw.actor),
    text,
    createdAt: raw.created_at ?? "",
  }
}

/** GitHub's timeline of an issue or pull request, as the entries the panel shows, in the order GitHub gave. */
export function toTimeline(raw: readonly unknown[]): TimelineItem[] {
  const items = raw.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return []
    const value = item(entry as Raw)
    return value ? [value] : []
  })
  // GitHub records a merge as a merge and then a close. The page shows the merge.
  return items.filter((value, index) => {
    const before = items[index - 1]
    return !(value.kind === "event" && value.event === "closed" && before?.kind === "event" && before.event === "merged")
  })
}

type RawComment = { id?: number; pull_request_review_id?: number | null; diff_hunk?: string | null }

export function toConversation(timeline: readonly unknown[], comments: readonly unknown[]): Conversation {
  return {
    items: toTimeline(timeline),
    comments: Object.fromEntries(
      (comments as readonly RawComment[])
        .filter((comment) => comment && typeof comment.id === "number")
        .map((comment) => [
          String(comment.id),
          {
            ...(comment.pull_request_review_id ? { reviewId: comment.pull_request_review_id } : {}),
            ...(comment.diff_hunk ? { diffHunk: comment.diff_hunk } : {}),
          },
        ]),
    ),
  }
}

type RawCommit = {
  sha: string
  html_url: string
  author: { login?: string } | null
  commit: {
    message: string
    author: { name?: string; date?: string } | null
    committer: { name?: string; date?: string } | null
    verification?: { verified?: boolean } | null
  }
}

export function toCommits(raw: readonly unknown[]): PullCommit[] {
  return (raw as readonly RawCommit[]).map((entry) => {
    const [message, ...rest] = entry.commit.message.split("\n")
    const body = rest.join("\n").trim()
    return {
      sha: entry.sha,
      message,
      ...(body ? { body } : {}),
      author: entry.author?.login ?? entry.commit.author?.name ?? "ghost",
      date: entry.commit.committer?.date ?? entry.commit.author?.date ?? "",
      url: entry.html_url,
      verified: !!entry.commit.verification?.verified,
    }
  })
}

/** Everything under the description of an issue or pull request, read from GitHub. */
export async function conversation(ref: ItemRef, kind: "pull" | "issue"): Promise<Conversation> {
  const [timeline, comments] = await Promise.all([
    restPages<unknown>(`repos/${ref.repo}/issues/${ref.number}/timeline?per_page=100`),
    kind === "pull" ? restPages<unknown>(`repos/${ref.repo}/pulls/${ref.number}/comments?per_page=100`) : Promise.resolve([]),
  ])
  return toConversation(timeline, comments)
}

export async function pullCommits(ref: ItemRef): Promise<PullCommit[]> {
  return toCommits(await restPages<unknown>(`repos/${ref.repo}/pulls/${ref.number}/commits?per_page=100`))
}
