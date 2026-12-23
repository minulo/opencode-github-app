import type { BranchStatus } from "../shared/types"
import { itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS, agentMergeTone, checkLabel, reviewLabel } from "../shared/format"
import { agentMergeFor, createPull, mergePull, sendPrompt } from "./actions"
import { changesPill } from "./changes"
import { app, services, version } from "./kit"
import { ACTIVE_JOBS } from "./model"
import { icons } from "./parts"
import { useState } from "./state"

/** The pull request of a session's branch, above its message box: how it is doing, and what can be done with it. */
function pullPill(status: BranchStatus | undefined, target: { sessionID: string; directory: string }): ComposerPillView | undefined {
  const state = useState()
  if (!status?.repo || !status.branch || status.branch === status.defaultBranch) return undefined
  const { directory } = target
  const { pull } = status
  if (!pull)
    return {
      label: "Create pull request",
      icon: icons.pull,
      title: `${status.branch} has no pull request yet`,
      rows: [{ id: "create", label: "Create pull request", icon: icons.pull, run: () => createPull(directory) }],
    }

  const known = state.jobs.get(itemKey(pull)) ?? status.agentMerge
  const job = known && ACTIVE_JOBS.has(known.status) ? known : undefined
  const tone: Tone | undefined = job
    ? agentMergeTone(job)
    : pull.checks === "failure"
      ? "danger"
      : pull.checks === "pending"
        ? "warning"
        : pull.checks === "success"
          ? "success"
          : undefined
  const review = reviewLabel(pull.reviewDecision)
  const rows: ComposerPillRow[] = [{ id: "open", label: "Open pull request", icon: "review", ...(review ? { detail: review } : {}), run: () => state.openPull(pull) }]
  if (pull.checksSummary.failed > 0)
    rows.push({
      id: "fix",
      label: "Fix failing checks",
      icon: "circle-x",
      tone: "danger",
      detail: `${pull.checksSummary.failed} failing`,
      run: () => void sendPrompt(pull, "fix-checks", target),
    })
  if (pull.reviewDecision === "CHANGES_REQUESTED" || pull.comments > 0)
    rows.push({ id: "feedback", label: "Address review feedback", icon: "comment", run: () => void sendPrompt(pull, "address-feedback", target) })
  rows.push(
    {
      id: "agent-merge",
      label: job ? `Agent Merge: ${AGENT_MERGE_LABELS[job.status]}` : "Turn on Agent Merge…",
      icon: icons.agent,
      ...(job ? { tone: agentMergeTone(job), detail: job.detail } : {}),
      run: () => agentMergeFor(pull, target),
    },
    { id: "merge", label: "Merge…", icon: icons.merged, run: () => mergePull(pull) },
    { id: "github", label: "Open on GitHub", icon: "square-arrow-top-right", run: () => services().System.OpenExternal(pull.url) },
    { id: "refresh", label: "Refresh", icon: "refresh", run: () => void state.loadBranch(directory, true) },
  )
  return {
    label: `#${pull.number} · ${job ? AGENT_MERGE_LABELS[job.status] : checkLabel(pull.checks, pull.checksSummary)}`,
    icon: job ? (job.status === "fixing" || job.status === "merging" ? icons.working : icons.agent) : pull.isDraft ? icons.draft : icons.pull,
    ...(tone ? { tone } : {}),
    title: `${pull.repo}#${pull.number}: ${pull.title}`,
    rows,
  }
}

/** The pills above a session's message box: what its folder has changed, and its branch's pull request. */
export function addPills() {
  const state = useState()
  // `version` tells OpenCode that a pill goes by the panel's signal, so it asks again when something changes.
  app().AddComposerPill({
    id: "changes",
    order: 5,
    show: ({ directory }) => {
      version()
      const status = state.branch(directory)
      return changesPill(status, {
        openFiles: () => {
          const pull = status?.pull
          if (pull) state.open({ page: "pull", repo: pull.repo, number: pull.number, tab: "files" })
        },
        createPull: () => createPull(directory),
        refresh: () => void state.loadBranch(directory, true),
      })
    },
  })
  app().AddComposerPill({
    id: "pull",
    order: 10,
    show: ({ sessionId, directory }) => {
      version()
      return pullPill(state.branch(directory), { sessionID: sessionId, directory })
    },
  })
}
