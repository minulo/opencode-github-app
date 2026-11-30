import type { Check, Conversation, ReviewThread, TimelineEntry, TimelineItem } from "../shared/types"

/** A review thread with the code it was written on, when GitHub gave it. */
export type ThreadView = ReviewThread & { diffHunk?: string }

/** One entry of the conversation under an issue's or a pull request's description. */
export type Entry =
  | { kind: "comment"; item: Extract<TimelineItem, { kind: "comment" }> }
  | { kind: "review"; item: Extract<TimelineItem, { kind: "review" }>; threads: ThreadView[] }
  | { kind: "thread"; thread: ThreadView }
  | { kind: "commits"; commits: Array<Extract<TimelineItem, { kind: "commit" }>> }
  | { kind: "event"; item: Extract<TimelineItem, { kind: "event" }> }

export type HunkLine = { type: "add" | "del" | "context"; text: string }

/** The comments and reviews a page loads with its item, as timeline items, for when the full timeline isn't there. */
function known(timeline: readonly TimelineEntry[]): TimelineItem[] {
  return timeline.map((entry) =>
    entry.type === "review"
      ? { kind: "review", id: entry.id, author: entry.author, body: entry.body, state: entry.state ?? "COMMENTED", createdAt: entry.createdAt, url: entry.url }
      : { kind: "comment", id: entry.id, author: entry.author, body: entry.body, createdAt: entry.createdAt, url: entry.url },
  )
}

const when = (entry: Entry) =>
  entry.kind === "thread" ? (entry.thread.comments[0]?.createdAt ?? "") : entry.kind === "commits" ? (entry.commits[0]?.createdAt ?? "") : entry.item.createdAt

/**
 * A pull request's conversation as GitHub lays it out: each review with the threads it started, commits that were
 * pushed together as one entry, and every thread shown even when its review is not among the entries.
 */
export function pullEntries(pull: { timeline: readonly TimelineEntry[]; threads: readonly ReviewThread[] }, conversation: Conversation | undefined): Entry[] {
  const items = conversation?.items ?? known(pull.timeline)
  const threads: ThreadView[] = pull.threads.map((thread) => {
    const diffHunk = conversation?.comments[String(thread.comments[0]?.id)]?.diffHunk
    return diffHunk ? { ...thread, diffHunk } : thread
  })
  const reviewOf = (thread: ThreadView) => conversation?.comments[String(thread.comments[0]?.id)]?.reviewId
  const placed = new Set<string>()
  const entries: Entry[] = []
  for (const item of items) {
    if (item.kind === "commit") {
      const last = entries.at(-1)
      if (last?.kind === "commits") last.commits.push(item)
      else entries.push({ kind: "commits", commits: [item] })
    } else if (item.kind === "review") {
      const own = item.reviewId === undefined ? [] : threads.filter((thread) => reviewOf(thread) === item.reviewId)
      own.forEach((thread) => placed.add(thread.id))
      // Replying to a thread makes a review with no words and no thread of its own: the reply is in the thread.
      if (item.state === "COMMENTED" && !item.body.trim() && !own.length) continue
      entries.push({ kind: "review", item, threads: own })
    } else if (item.kind === "comment") entries.push({ kind: "comment", item })
    else entries.push({ kind: "event", item })
  }
  for (const thread of threads) {
    if (placed.has(thread.id)) continue
    const entry: Entry = { kind: "thread", thread }
    const after = entries.findIndex((other) => when(other) > when(entry))
    entries.splice(after < 0 ? entries.length : after, 0, entry)
  }
  return entries
}

export function issueEntries(issue: { timeline: readonly TimelineEntry[] }, conversation: Conversation | undefined): Entry[] {
  return pullEntries({ timeline: issue.timeline, threads: [] }, conversation)
}

/** The last lines of the code a review comment was written on, which is how much GitHub shows above the comment. */
export function hunkTail(diffHunk: string | undefined, lines: number): HunkLine[] {
  if (!diffHunk) return []
  return diffHunk
    .split("\n")
    .filter((line) => !line.startsWith("@@") && !line.startsWith("\\"))
    .slice(-lines)
    .map((line) => ({ type: line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "context", text: line.slice(1) }))
}

/** Events that say how a pull request or issue ended. They stay when only what people said is shown. */
const ENDINGS: readonly string[] = ["merged", "closed", "reopened"]

/** A conversation with only what people said: comments, reviews and threads, and how it ended. */
export function talkOnly(entries: readonly Entry[]): Entry[] {
  return entries.filter((entry) => (entry.kind === "event" ? ENDINGS.includes(entry.item.event) : entry.kind !== "commits"))
}

export type CheckGroup = { id: "failing" | "running" | "passing" | "skipped"; label: string; checks: Check[]; open: boolean }

/**
 * Checks in groups, the ones that need attention first. While a check is failing or running, the ones that passed or
 * were skipped start folded away, as they do in the GitHub Copilot app.
 */
export function checkGroups(checks: readonly Check[]): CheckGroup[] {
  const of = (...states: Check["state"][]) => checks.filter((check) => states.includes(check.state))
  const failing = of("failure")
  const running = of("pending")
  const busy = failing.length + running.length > 0
  const groups: CheckGroup[] = [
    { id: "failing", label: "Failing", checks: failing, open: true },
    { id: "running", label: "In progress", checks: running, open: true },
    { id: "passing", label: "Successful", checks: of("success"), open: !busy },
    { id: "skipped", label: "Skipped", checks: of("neutral", "none"), open: false },
  ]
  return groups.filter((group) => group.checks.length > 0)
}
