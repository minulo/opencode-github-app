import type { SessionEntry } from "../shared/types"

type Listable = { parentID?: unknown; time: { archived?: unknown } }

/** Whether the panel lists a session: not a child session, and not an archived one, which OpenCode's session search leaves out too. */
export function listed(session: Listable) {
  return !session.parentID && !session.time.archived
}

type SessionRecord = {
  id: string
  title?: string
  agent?: string
  outcome?: "succeeded" | "failed" | "interrupted"
  metadata?: unknown
  time: { created: number; updated: number; busy?: number; idle?: number; viewed?: number; archived?: number }
  location: { directory: string }
}

/** A session as the panel lists it: OpenCode's record, with the repository and branch found in its folder. */
export function toSessionEntry(
  session: SessionRecord,
  found: { repo?: string; branch?: string; worktree: boolean },
): SessionEntry {
  const meta = (session.metadata as Record<string, unknown> | undefined)?.["github-app"] as
    | { repo?: string; number?: number; kind?: string; intent?: string }
    | undefined
  const { busy, idle } = session.time
  return {
    id: session.id,
    title: session.title || "Untitled session",
    directory: session.location.directory,
    repo: meta?.repo ?? found.repo,
    branch: found.branch,
    status: busy && (!idle || busy > idle) ? "running" : "idle",
    worktree: found.worktree,
    agent: session.agent,
    createdAt: session.time.created,
    // Not `time.updated`: OpenCode moves that on when a session is only opened, and the list goes by this time.
    updatedAt: Math.max(session.time.created, busy ?? 0, idle ?? 0),
    item:
      meta?.kind && meta.number
        ? { kind: meta.kind === "issue" ? "issue" : "pull", number: meta.number, intent: meta.intent }
        : undefined,
    idleAt: idle,
    viewedAt: session.time.viewed,
    outcome: session.outcome,
    archived: session.time.archived ? true : undefined,
  }
}
