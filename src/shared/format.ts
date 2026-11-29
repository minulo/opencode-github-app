import type { AgentMergeJob, CheckState, ChecksSummary, Item, ReviewDecision } from "./types"

export function relativeTime(iso: string | number | undefined, now = Date.now()) {
  if (!iso) return ""
  const time = typeof iso === "number" ? iso : Date.parse(iso)
  if (!Number.isFinite(time)) return ""
  const seconds = Math.max(0, Math.round((now - time) / 1000))
  if (seconds < 60) return "now"
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d`
  return new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

export function checkGlyph(state: CheckState) {
  switch (state) {
    case "success":
      return "✓"
    case "failure":
      return "✗"
    case "pending":
      return "●"
    case "neutral":
      return "–"
    default:
      return "○"
  }
}

export function checkLabel(state: CheckState, summary?: ChecksSummary) {
  switch (state) {
    case "success":
      return summary ? `${summary.passed}/${summary.total} checks passed` : "Checks passed"
    case "failure":
      return summary ? `${summary.failed} failing check${summary.failed === 1 ? "" : "s"}` : "Checks failing"
    case "pending":
      return summary ? `${summary.pending} check${summary.pending === 1 ? "" : "s"} running` : "Checks running"
    case "neutral":
      return "Checks skipped"
    default:
      return "No checks"
  }
}

export function reviewLabel(decision: ReviewDecision) {
  switch (decision) {
    case "APPROVED":
      return "Approved"
    case "CHANGES_REQUESTED":
      return "Changes requested"
    case "REVIEW_REQUIRED":
      return "Review required"
    default:
      return ""
  }
}

export function reviewStateLabel(state: string) {
  switch (state) {
    case "APPROVED":
      return "approved"
    case "CHANGES_REQUESTED":
      return "requested changes"
    case "COMMENTED":
      return "commented"
    case "DISMISSED":
      return "dismissed"
    case "REQUESTED":
      return "review requested"
    case "PENDING":
      return "pending"
    default:
      return state.toLowerCase()
  }
}

export function itemLabel(item: { repo: string; number: number }) {
  return `${item.repo}#${item.number}`
}

export function repoName(repo: string) {
  return repo.split("/")[1] ?? repo
}

export function matches(item: Item, query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return (
    item.title.toLowerCase().includes(q) ||
    item.repo.toLowerCase().includes(q) ||
    `#${item.number}`.includes(q) ||
    item.author.toLowerCase().includes(q)
  )
}

export const AGENT_MERGE_LABELS: Record<AgentMergeJob["status"], string> = {
  watching: "Watching",
  fixing: "Fixing",
  "waiting-review": "Waiting for review",
  ready: "Ready to merge",
  merging: "Merging",
  merged: "Merged",
  blocked: "Needs attention",
  stopped: "Stopped",
  closed: "Closed",
}

export function agentMergeTone(job: AgentMergeJob): "success" | "warning" | "danger" | undefined {
  if (job.status === "merged" || job.status === "ready") return "success"
  if (job.status === "blocked") return "danger"
  if (job.status === "fixing" || job.status === "waiting-review") return "warning"
  return undefined
}

export type DiffLine = {
  type: "hunk" | "add" | "del" | "context" | "meta"
  text: string
  oldLine?: number
  newLine?: number
}

/** The lines of a unified diff patch, numbered on each side. */
export function parsePatch(patch: string | undefined): DiffLine[] {
  if (!patch) return []
  const lines: DiffLine[] = []
  let oldLine = 0
  let newLine = 0
  for (const raw of patch.split("\n")) {
    const hunk = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (hunk) {
      oldLine = Number(hunk[1])
      newLine = Number(hunk[2])
      lines.push({ type: "hunk", text: raw })
      continue
    }
    if (raw.startsWith("\\")) {
      lines.push({ type: "meta", text: raw })
      continue
    }
    const sign = raw[0]
    const text = raw.slice(1)
    if (sign === "+") lines.push({ type: "add", text, newLine: newLine++ })
    else if (sign === "-") lines.push({ type: "del", text, oldLine: oldLine++ })
    else lines.push({ type: "context", text, oldLine: oldLine++, newLine: newLine++ })
  }
  return lines
}

/** The side and line a review comment attaches to for a diff line. */
export function commentAnchor(line: DiffLine): { side: "LEFT" | "RIGHT"; line: number } | undefined {
  if (line.type === "add" || line.type === "context") return line.newLine ? { side: "RIGHT", line: line.newLine } : undefined
  if (line.type === "del") return line.oldLine ? { side: "LEFT", line: line.oldLine } : undefined
  return undefined
}

/** Retries a call while the plugin is still starting at a new location. */
export async function retryUnavailable<T>(call: () => Promise<T>, tries = 5): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call()
    } catch (error) {
      const type = error && typeof error === "object" && "type" in error ? (error as { type?: unknown }).type : undefined
      if (type !== "rpc.unavailable" || attempt >= tries) throw error
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt))
    }
  }
}
