import type { Plugin } from "@opencode/plugin"
import type { AgentMergeJob, AgentMergeOptions, ItemRef, MergeMethod, PullDetail, Settings } from "../shared/types"
import { itemKey } from "../shared/types"
import { errorMessage } from "../rpc"
import { CommandError, gitOk } from "./exec"
import { failedLogs, mergePull, pullDetail, updateBranch, viewer } from "./github"
import { conflictPrompt, feedbackPrompt, fixChecksPrompt } from "./prompts"
import { currentBranch, remotes } from "./repos"

type Context = Plugin.Context

const ACTIVE = new Set<AgentMergeJob["status"]>(["watching", "fixing", "waiting-review", "ready", "merging", "blocked"])

export function isActive(job: AgentMergeJob) {
  return ACTIVE.has(job.status)
}

function storageKey(ref: ItemRef) {
  return `agent-merge/${itemKey(ref)}`
}

function pickMethod(pull: PullDetail, wanted: MergeMethod): MergeMethod {
  if (pull.mergeMethods[wanted]) return wanted
  return (["squash", "merge", "rebase"] as const).find((method) => pull.mergeMethods[method]) ?? wanted
}

async function pushCommand(directory: string, headRef: string) {
  const branch = await currentBranch(directory)
  if (!branch || branch === headRef) return "git push"
  const remote = (await gitOk(directory, ["config", `branch.${branch}.remote`])) || "origin"
  return `git push ${remote} HEAD:${headRef}`
}

async function remoteFor(directory: string, repo: string) {
  return (await remotes(directory)).find((remote) => remote.repo === repo)?.name ?? "origin"
}

/**
 * Agent Merge carries a pull request to merge: it watches CI and reviews, asks the session's agent to fix failing
 * checks, conflicts and review feedback, keeps the branch up to date, and merges once every requirement passes.
 * One runner serves every plugin instance in the server process.
 */
export class AgentMerge {
  private readonly jobs = new Map<string, AgentMergeJob>()
  private timer: ReturnType<typeof setInterval> | undefined
  private ticking = false
  private loaded: Promise<void> | undefined

  constructor(
    private readonly host: () => Context | undefined,
    private readonly settings: () => Promise<Settings>,
    private readonly emit: (job: AgentMergeJob) => void,
  ) {}

  start() {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), 15_000)
    void this.load().then(() => this.tick())
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }

  private load() {
    this.loaded ??= (async () => {
      const ctx = this.host()
      if (!ctx) return
      let after: string | undefined
      for (let page = 0; page < 20; page++) {
        const result = await ctx.storage.scan({ prefix: "agent-merge/", after, limit: 200 })
        for (const entry of result.entries) {
          const job = entry.value as unknown as AgentMergeJob
          if (job && typeof job === "object" && job.repo) this.jobs.set(itemKey(job), job)
        }
        if (!result.next) break
        after = result.next
      }
    })().catch(() => {
      this.loaded = undefined
    })
    return this.loaded
  }

  async list() {
    await this.load()
    return [...this.jobs.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async get(ref: ItemRef) {
    await this.load()
    return this.jobs.get(itemKey(ref))
  }

  async forSession(sessionID: string) {
    await this.load()
    return [...this.jobs.values()].filter((job) => job.sessionID === sessionID)
  }

  private async save(job: AgentMergeJob, notify = true) {
    job.updatedAt = Date.now()
    this.jobs.set(itemKey(job), job)
    await this.host()?.storage.set(storageKey(job), job as unknown as Parameters<Context["storage"]["set"]>[1])
    if (notify) this.emit(job)
  }

  async enable(
    ref: ItemRef & Partial<AgentMergeOptions> & { sessionID: string; directory: string },
  ): Promise<AgentMergeJob> {
    await this.load()
    const pull = await pullDetail(ref)
    if (pull.state !== "OPEN") throw new CommandError(`#${pull.number} is ${pull.state.toLowerCase()}`, "not_open")
    const settings = await this.settings()
    const now = Date.now()
    const job: AgentMergeJob = {
      repo: ref.repo,
      number: ref.number,
      title: pull.title,
      url: pull.url,
      sessionID: ref.sessionID,
      directory: ref.directory,
      fixChecks: ref.fixChecks ?? true,
      addressFeedback: ref.addressFeedback ?? true,
      merge: ref.merge ?? true,
      method: pickMethod(pull, ref.method ?? settings.mergeMethod),
      maxAttempts: ref.maxAttempts ?? settings.maxAttempts,
      status: "watching",
      detail: "Checking the pull request…",
      attempts: 0,
      handledComments: [],
      handledReviews: [],
      createdAt: now,
      updatedAt: now,
      nextCheckAt: now,
    }
    await this.save(job)
    void this.tick()
    return job
  }

  async disable(ref: ItemRef) {
    await this.load()
    const job = this.jobs.get(itemKey(ref))
    if (!job) return
    this.jobs.delete(itemKey(ref))
    await this.host()?.storage.remove(storageKey(ref))
    this.emit({ ...job, status: "stopped", detail: "Stopped", updatedAt: Date.now() })
  }

  /** Checks a session's jobs soon after its agent goes idle, for example after pushing a fix. */
  async poke(sessionID: string) {
    for (const job of await this.forSession(sessionID)) {
      if (!isActive(job)) continue
      job.nextCheckAt = Math.min(job.nextCheckAt ?? Infinity, Date.now() + 20_000)
    }
  }

  private async tick() {
    if (this.ticking || !this.host()) return
    this.ticking = true
    try {
      await this.load()
      const settings = await this.settings()
      for (const job of [...this.jobs.values()]) {
        if (!isActive(job) || (job.nextCheckAt ?? 0) > Date.now()) continue
        try {
          await this.step(job, settings)
        } catch (error) {
          job.detail = `Couldn't check the pull request: ${errorMessage(error)}`
          job.nextCheckAt = Date.now() + settings.pollSeconds * 2_000
          await this.save(job)
        }
      }
    } finally {
      this.ticking = false
    }
  }

  private async session(sessionID: string) {
    const ctx = this.host()
    const info = await ctx?.session.get({ sessionID }).catch(() => undefined)
    if (!info) return { exists: false, busy: false }
    const busy = !!info.time.busy && (!info.time.idle || info.time.busy > info.time.idle)
    return { exists: true, busy }
  }

  private async prompt(job: AgentMergeJob, text: string) {
    const ctx = this.host()
    if (!ctx) throw new CommandError("OpenCode isn't ready", "unavailable")
    await ctx.session.prompt({
      sessionID: job.sessionID,
      text,
      delivery: "queue",
      metadata: { "github-app": { agentMerge: true, repo: job.repo, number: job.number } },
    })
    job.attempts += 1
    job.lastPromptAt = Date.now()
  }

  private async update(job: AgentMergeJob, status: AgentMergeJob["status"], detail: string, delay: number) {
    const changed = job.status !== status || job.detail !== detail
    job.status = status
    job.detail = detail
    job.nextCheckAt = Date.now() + delay
    await this.save(job, changed)
  }

  private async step(job: AgentMergeJob, settings: Settings) {
    const poll = settings.pollSeconds * 1_000
    const pull = await pullDetail(job)
    job.title = pull.title
    if (pull.state === "MERGED") return this.update(job, "merged", "Merged", Infinity)
    if (pull.state === "CLOSED") return this.update(job, "closed", "The pull request was closed", Infinity)

    const session = await this.session(job.sessionID)
    if (!session.exists) return this.update(job, "blocked", "The session was deleted: turn Agent Merge on again from a session", poll * 5)
    if (session.busy) return this.update(job, job.status === "blocked" ? "watching" : job.status, "Waiting for the agent to finish", 30_000)

    const outOfAttempts = job.attempts >= job.maxAttempts
    const promptedForThisCommit = job.handledCheckSha === pull.headSha
    const idleSincePrompt = job.lastPromptAt ? Date.now() - job.lastPromptAt : Infinity

    if (pull.mergeable === "CONFLICTING") {
      if (!job.fixChecks) return this.update(job, "blocked", "Merge conflicts with the base branch", poll)
      if (promptedForThisCommit && idleSincePrompt > 120_000)
        return this.update(job, "blocked", "The agent finished without resolving the conflicts", poll * 5)
      if (promptedForThisCommit) return this.update(job, "fixing", "Waiting for the agent to push the conflict resolution", poll)
      if (outOfAttempts) return this.update(job, "blocked", `Merge conflicts remain after ${job.attempts} attempts`, poll * 5)
      const remote = await remoteFor(job.directory, job.repo)
      await this.prompt(job, conflictPrompt(pull, remote, await pushCommand(job.directory, pull.headRef)))
      job.handledCheckSha = pull.headSha
      return this.update(job, "fixing", "Asked the agent to resolve merge conflicts", poll)
    }

    if (pull.checksSummary.failed > 0) {
      if (!job.fixChecks) return this.update(job, "blocked", `${pull.checksSummary.failed} failing checks`, poll)
      if (promptedForThisCommit && idleSincePrompt > 120_000)
        return this.update(job, "blocked", "The agent finished without pushing a fix for the failing checks", poll * 5)
      if (promptedForThisCommit) return this.update(job, "fixing", "Waiting for the agent to push a fix", poll)
      if (outOfAttempts) return this.update(job, "blocked", `Checks still failing after ${job.attempts} attempts`, poll * 5)
      const logs = await failedLogs(job.repo, pull.checkRuns)
      await this.prompt(job, fixChecksPrompt(pull, logs, await pushCommand(job.directory, pull.headRef)))
      job.handledCheckSha = pull.headSha
      return this.update(job, "fixing", `Asked the agent to fix ${pull.checksSummary.failed} failing checks`, poll)
    }

    if (job.addressFeedback) {
      const me = await viewer()
      const threads = pull.threads.filter((thread) => {
        const last = thread.comments.at(-1)
        return !thread.isResolved && last && last.author !== me && !job.handledComments.includes(last.id)
      })
      const reviews = pull.timeline.filter(
        (entry) => entry.type === "review" && entry.state === "CHANGES_REQUESTED" && !job.handledReviews.includes(entry.id),
      )
      if (threads.length || reviews.length) {
        if (outOfAttempts) return this.update(job, "blocked", `Review feedback remains after ${job.attempts} attempts`, poll * 5)
        await this.prompt(job, feedbackPrompt(pull, threads, reviews, await pushCommand(job.directory, pull.headRef)))
        job.handledComments.push(...threads.map((thread) => thread.comments.at(-1)!.id))
        job.handledReviews.push(...reviews.map((review) => review.id))
        return this.update(job, "fixing", `Asked the agent to address ${threads.length + reviews.length} review comments`, poll)
      }
    }

    if (pull.checksSummary.pending > 0)
      return this.update(job, "watching", `Waiting for ${pull.checksSummary.pending} of ${pull.checksSummary.total} checks`, poll)
    if (pull.isDraft) return this.update(job, "blocked", "The pull request is a draft: mark it ready for review", poll * 2)
    if (pull.reviewDecision === "CHANGES_REQUESTED")
      return this.update(job, "waiting-review", "Changes requested: waiting for the reviewer to re-review", poll * 2)
    if (pull.reviewDecision === "REVIEW_REQUIRED")
      return this.update(job, "waiting-review", "Waiting for required approvals", poll * 2)

    switch (pull.mergeStateStatus) {
      case "BEHIND":
        await updateBranch(job)
        return this.update(job, "watching", "Updated the branch with the base branch: waiting for checks", poll)
      case "BLOCKED":
        return this.update(job, "waiting-review", "Blocked by branch protection rules", poll * 2)
      case "UNKNOWN":
        return this.update(job, "watching", "GitHub is computing mergeability", 20_000)
      case "DIRTY":
        return this.update(job, "blocked", "The branch can't be merged cleanly", poll)
    }

    if (!job.merge) return this.update(job, "ready", "Ready to merge", poll * 2)
    if (!pull.viewerCanMerge) return this.update(job, "blocked", "You don't have permission to merge this repository", poll * 5)
    await this.update(job, "merging", "Merging…", poll)
    const result = await mergePull(job, pickMethod(pull, job.method), { deleteBranch: settings.deleteBranch })
    if (result.merged) return this.update(job, "merged", `Merged with ${job.method}`, Infinity)
    return this.update(job, "blocked", result.message || "GitHub refused the merge", poll * 2)
  }
}
