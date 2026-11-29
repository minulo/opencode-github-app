import { createSignal, onCleanup } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { createKeyed, type Plugin, type SessionRef } from "@opencode/plugin/gui"
import { GitHubApp, errorMessage } from "../rpc"
import type { AgentMergeJob, BranchStatus, Inbox, ItemRef, RepoOverview, Settings } from "../shared/types"
import { itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS } from "../shared/format"
import type { definition } from "./definition"

export type Ctx = Parameters<Plugin.Setup<typeof definition>>[0]

export const SERVER = "sidecar"

export type State = ReturnType<typeof createState>

let current: State | undefined

export function useState() {
  if (!current) throw new Error("GitHub plugin state is not ready")
  return current
}

export function pullTabId(ref: ItemRef) {
  return `pr/${ref.repo}/${ref.number}`
}

export function issueTabId(ref: ItemRef) {
  return `issue/${ref.repo}/${ref.number}`
}

export function parseTabId(id: string): ({ kind: "pull" | "issue" } & ItemRef) | undefined {
  const match = id.match(/^(pr|issue)\/([^/]+\/[^/]+)\/(\d+)$/)
  if (!match) return undefined
  return { kind: match[1] === "pr" ? "pull" : "issue", repo: match[2], number: Number(match[3]) }
}

export function createState(ctx: Ctx) {
  const gh = () => ctx.client.rpc(GitHubApp)

  const [inbox, setInbox] = createSignal<Inbox>()
  const [inboxLoading, setInboxLoading] = createSignal(false)
  const [inboxError, setInboxError] = createSignal<string>()
  let inboxRequest: Promise<void> | undefined

  const loadInbox = (refresh = false) => {
    if (inboxRequest && !refresh) return inboxRequest
    setInboxLoading(true)
    const request = gh()
      .inbox({ refresh })
      .then((value) => {
        setInbox(value)
        setInboxError(undefined)
      })
      .catch((error) => {
        setInboxError(errorMessage(error))
      })
      .finally(() => {
        setInboxLoading(false)
        if (inboxRequest === request) inboxRequest = undefined
      })
    inboxRequest = request
    return request
  }

  const [branches, setBranches] = createStore<Record<string, BranchStatus & { at: number }>>({})
  const branchRequests = new Map<string, Promise<void>>()

  const loadBranch = (directory: string, refresh = false) => {
    const pending = branchRequests.get(directory)
    if (pending && !refresh) return pending
    const request = gh()
      .branch({ directory, refresh })
      .then((value) => setBranches(directory, reconcile({ ...value, at: Date.now() })))
      .catch((error) => setBranches(directory, reconcile({ directory, error: errorMessage(error), at: Date.now() })))
      .finally(() => {
        if (branchRequests.get(directory) === request) branchRequests.delete(directory)
      })
    branchRequests.set(directory, request)
    return request
  }

  /** The branch status of a folder, loading it when missing or older than a minute. Safe to call while rendering. */
  const branch = (directory: string | undefined) => {
    if (!directory) return undefined
    const value = branches[directory]
    if ((!value || Date.now() - value.at > 60_000) && !branchRequests.has(directory))
      queueMicrotask(() => void loadBranch(directory))
    return value
  }

  const [repos, setRepos] = createStore<Record<string, (RepoOverview & { at: number }) | { error: string; at: number }>>({})
  const repoRequests = new Map<string, Promise<void>>()

  const loadRepo = (directory: string, refresh = false) => {
    const pending = repoRequests.get(directory)
    if (pending && !refresh) return pending
    const request = gh()
      .repository({ directory, refresh })
      .then((value) => setRepos(directory, reconcile({ ...value, at: Date.now() })))
      .catch((error) => setRepos(directory, reconcile({ error: errorMessage(error), at: Date.now() })))
      .finally(() => {
        if (repoRequests.get(directory) === request) repoRequests.delete(directory)
      })
    repoRequests.set(directory, request)
    return request
  }

  const [jobs, setJobs] = createStore<Record<string, AgentMergeJob>>({})
  const loadJobs = () =>
    gh()
      .agentMergeJobs({})
      .then((value) => setJobs(reconcile(Object.fromEntries(value.jobs.map((job) => [itemKey(job), job])))))
      .catch(() => undefined)

  const [settings, setSettings] = createSignal<Settings>()
  const loadSettings = () =>
    gh()
      .settings({})
      .then(setSettings)
      .catch(() => undefined)

  /** Bumped when a pull request or issue changes, so open views reload it. */
  const [versions, setVersions] = createStore<Record<string, number>>({})
  const bump = (key: string) => setVersions(key, (value) => (value ?? 0) + 1)

  const [titles, setTitles] = createStore<Record<string, string>>({})

  const notified = new Map<string, string>()
  const onJob = (job: AgentMergeJob) => {
    const key = itemKey(job)
    if (job.status === "stopped") setJobs(key, undefined!)
    else setJobs(key, reconcile(job))
    if (job.directory) void loadBranch(job.directory, true)
    bump(key)
    if (notified.get(key) === job.status) return
    notified.set(key, job.status)
    if (job.status !== "merged" && job.status !== "blocked") return
    const title = job.status === "merged" ? `Merged #${job.number}` : `Agent Merge needs attention on #${job.number}`
    ctx.toast.show({
      variant: job.status === "merged" ? "success" : "error",
      title,
      description: job.status === "merged" ? job.title : job.detail,
      icon: job.status === "merged" ? ctx.icons.merged : ctx.icons.agent,
      actions: [{ label: "Open", run: () => openPull(job) }],
    })
    void ctx.attention.notify({
      title,
      message: job.status === "merged" ? job.title : `${AGENT_MERGE_LABELS[job.status]}: ${job.detail}`,
      variant: job.status === "merged" ? "default" : "error",
      session: { server: SERVER, id: job.sessionID },
      id: `github-app:${key}:${job.status}:${job.updatedAt}`,
    })
  }

  createKeyed(
    () => ctx.client,
    (client) => {
      const rpc = client.rpc(GitHubApp)
      const offChanged = rpc.events.on("changed", (event) => {
        const data = event.data
        if (data.scope === "inbox" || data.scope === "pull") void loadInbox()
        if (data.repo && data.number) bump(itemKey({ repo: data.repo, number: data.number }))
        if (data.directory) void loadBranch(data.directory, true)
        else if (data.scope === "pull") for (const directory of Object.keys(branches)) void loadBranch(directory, true)
        if (data.scope === "settings") void loadSettings()
      })
      const offJobs = rpc.events.on("agentMerge", (event) => onJob(event.data.job))
      onCleanup(() => {
        offChanged()
        offJobs()
      })
    },
  )

  createKeyed(
    () => ctx.sessions.current()?.directory,
    (directory) => {
      void loadBranch(directory)
      const timer = setInterval(() => void loadBranch(directory, true), 90_000)
      onCleanup(() => clearInterval(timer))
    },
  )

  const sessionRef = (sessionID: string) =>
    ctx.tabs.list().find((tab) => tab.session?.id === sessionID)?.session ??
    ctx.sessions.list().find((session) => session.id === sessionID)

  const openSession = (sessionID: string) => ctx.tabs.open({ server: SERVER, id: sessionID }, { focus: true })

  /** Opens a panel tab in a session, waiting for a session that was just opened to get its shell tab. */
  const openTab = (tabId: string, session?: SessionRef | string) => {
    const key = `${ctx.id}:${tabId}`
    const attempt = (tries: number) => {
      const ref = typeof session === "string" ? sessionRef(session) : (session ?? ctx.sessions.current())
      if (ref) return ctx.layout.open(key, ref, { tab: "select" })
      if (tries > 0) setTimeout(() => attempt(tries - 1), 250)
    }
    attempt(typeof session === "string" ? 12 : 0)
    return !!(typeof session === "string" ? true : (session ?? ctx.sessions.current()))
  }

  const state = {
    gh,
    inbox,
    inboxLoading,
    inboxError,
    loadInbox,
    branches,
    branch,
    loadBranch,
    repos,
    loadRepo,
    jobs,
    loadJobs,
    settings,
    loadSettings,
    versions,
    bump,
    titles,
    setTitles,
    sessionRef,
    openSession,
    openTab,
    openPull: (ref: ItemRef, session?: SessionRef | string) => openPull(ref, session),
    openIssue: (ref: ItemRef, session?: SessionRef | string) => openIssue(ref, session),
    openWork: (session?: SessionRef) => openWork(session),
    fallback: undefined as undefined | ((view: { kind: "work" } | ({ kind: "pull" | "issue" } & ItemRef)) => void),
    closeBrowser: undefined as undefined | (() => void),
  }

  function openPull(ref: ItemRef, session?: SessionRef | string) {
    if (!state.openTab(pullTabId(ref), session)) state.fallback?.({ kind: "pull", ...ref })
  }

  function openIssue(ref: ItemRef, session?: SessionRef | string) {
    if (!state.openTab(issueTabId(ref), session)) state.fallback?.({ kind: "issue", ...ref })
  }

  function openWork(session?: SessionRef) {
    if (!state.openTab("work", session)) state.fallback?.({ kind: "work" })
  }

  current = state
  void loadJobs()
  void loadSettings()
  return state
}
