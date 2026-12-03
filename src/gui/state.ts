import { createEffect, createMemo, createSignal, on, onCleanup, untrack } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { createKeyed, type Plugin, type SessionRef } from "@opencode/plugin/gui"
import { GitHubApp, errorMessage } from "../rpc"
import type {
  AgentMergeJob,
  BranchPull,
  BranchStatus,
  Inbox,
  Item,
  ItemRef,
  RepoEntry,
  RepoOverview,
  Repositories,
  SessionEntry,
  SessionLink,
  Settings,
  OpenEvent,
  PreparedEvent,
} from "../shared/types"
import { branchKey, itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS } from "../shared/format"
import { resilient } from "../shared/resilient"
import type { ListView } from "./model"
import { back, canBack, canForward, current as currentRoute, decode, encode, forward, HOME, replace, visit, type History, type Route } from "./nav"
import { keep, kept, remember, remembered } from "./remember"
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
  const rpc = resilient(() => ctx.client.rpc(GitHubApp))
  const gh = () => rpc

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

  type RepoItems = { defaultBranch: string; pulls: Item[]; issues: Item[]; links: Record<string, SessionLink> }

  const [repositories, setRepositories] = createSignal<Repositories>()
  const [repositoriesLoading, setRepositoriesLoading] = createSignal(false)
  const [repositoriesError, setRepositoriesError] = createSignal<string>()
  let repositoriesRequest: Promise<void> | undefined

  const loadRepositories = (refresh = false) => {
    if (repositoriesRequest && !refresh) return repositoriesRequest
    setRepositoriesLoading(true)
    const request = gh()
      .repositories({ refresh })
      .then((value) => {
        setRepositories(value)
        setRepositoriesError(undefined)
        // The catalog says which branch is each repository's default: sessions on it are looked up no more.
        void loadBranchPulls()
      })
      .catch((error) => {
        setRepositoriesError(errorMessage(error))
      })
      .finally(() => {
        setRepositoriesLoading(false)
        if (repositoriesRequest === request) repositoriesRequest = undefined
      })
    repositoriesRequest = request
    return request
  }

  const [repoItems, setRepoItems] = createStore<Record<string, (RepoItems & { at: number }) | { error: string; at: number }>>({})
  const repoItemRequests = new Map<string, Promise<void>>()

  const loadRepoItems = (repo: string, refresh = false) => {
    const pending = repoItemRequests.get(repo)
    if (pending && !refresh) return pending
    const request = gh()
      .repoItems({ repo })
      .then((value) => {
        setRepoItems(repo, reconcile({ ...value, at: Date.now() }))
      })
      .catch((error) => {
        setRepoItems(repo, reconcile({ error: errorMessage(error), at: Date.now() }))
      })
      .finally(() => {
        if (repoItemRequests.get(repo) === request) repoItemRequests.delete(repo)
      })
    repoItemRequests.set(repo, request)
    return request
  }

  const [sessions, setSessions] = createSignal<SessionEntry[]>([])
  const [sessionsLoading, setSessionsLoading] = createSignal(false)
  let sessionsRequest: Promise<void> | undefined

  /** The newest pull request of each session's branch, by `repo\nbranch`, from the server's lookup. */
  const [found, setFound] = createStore<Record<string, BranchPull>>({})
  /**
   * The pull request of each session's branch: your open pull requests from the inbox while the lookup has not
   * answered, and what the lookup found, in any state, once it has.
   */
  const branchPulls = createMemo(() => {
    const pulls: Record<string, BranchPull> = {}
    for (const pull of inbox()?.pulls ?? [])
      pulls[branchKey(pull.repo, pull.headRef)] = {
        repo: pull.repo,
        number: pull.number,
        title: pull.title,
        url: pull.url,
        state: pull.state,
        isDraft: pull.isDraft,
        checks: pull.checks,
      }
    return { ...pulls, ...found }
  })

  /** Looks up the pull request of every session's branch, except a repository's default branch. */
  const loadBranchPulls = (refresh = false) => {
    const defaults = new Map((repositories()?.repos ?? []).map((entry) => [entry.repo, entry.defaultBranch]))
    const heads = sessions()
      .filter((session) => session.repo && session.branch)
      .map((session) => ({ repo: session.repo!, branch: session.branch! }))
      .filter((head) => head.branch !== (defaults.get(head.repo) ?? "main") && head.branch !== "master")
    if (!heads.length) return Promise.resolve()
    return gh()
      .sessionPulls({ heads, refresh })
      .then((value) => setFound(reconcile(value.pulls)))
      .catch(() => undefined)
  }

  /**
   * The sessions whose running jobs the app was asked for. A job that starts while the app is connected reaches it by
   * itself; one that started before, such as a shell still running after a restart, only when asked for. Each session
   * is asked for once: from then on the app keeps its jobs up to date, across reconnects too. The requests go one at a
   * time, so the app's own are never held up behind them.
   */
  const jobsAsked = new Set<string>()
  let jobsQueue: Promise<unknown> = Promise.resolve()
  const syncJobs = (list: readonly SessionEntry[]) => {
    const synced = ctx.servers?.get(SERVER)?.data
    if (!synced) return
    for (const session of list) {
      if (jobsAsked.has(session.id)) continue
      jobsAsked.add(session.id)
      // An app without job data, or a session that is gone: the row goes by what else is known.
      jobsQueue = jobsQueue.then(() => synced.job.sync(session.id)).catch(() => undefined)
    }
  }

  const loadSessions = (refresh = false) => {
    if (sessionsRequest && !refresh) return sessionsRequest
    setSessionsLoading(true)
    const request = gh()
      .sessions({})
      .then((value) => {
        setSessions(value.sessions)
        syncJobs(value.sessions)
        void loadBranchPulls()
      })
      .catch(() => undefined)
      .finally(() => {
        setSessionsLoading(false)
        if (sessionsRequest === request) sessionsRequest = undefined
      })
    sessionsRequest = request
    return request
  }

  const [repoResults, setRepoResults] = createSignal<RepoEntry[]>()
  const [repoSearching, setRepoSearching] = createSignal(false)
  const [repoSearchError, setRepoSearchError] = createSignal<string>()

  const searchRepositories = async (query: string) => {
    const text = query.trim()
    if (!text) return setRepoResults(undefined)
    setRepoSearching(true)
    setRepoSearchError(undefined)
    try {
      setRepoResults((await gh().searchRepos({ query: text })).repos)
    } catch (error) {
      setRepoSearchError(errorMessage(error))
    } finally {
      setRepoSearching(false)
    }
  }

  /** The lists of the Pull requests and Issues views, by `kind/view id`. A failed list keeps its error apart from the others. */
  const [lists, setLists] = createStore<Record<string, { items: Item[]; at: number } | { error: string; at: number }>>({})
  const [listsLoading, setListsLoading] = createStore<Record<string, boolean>>({})
  const listRequests = new Map<string, Promise<void>>()

  const loadList = (kind: "pull" | "issue", view: ListView, refresh = false) => {
    const key = `${kind}/${view.id}`
    const pending = listRequests.get(key)
    if (pending && !refresh) return pending
    setListsLoading(key, true)
    const request = gh()
      .search({ query: view.query, repo: view.repo })
      .then((value) => setLists(key, reconcile({ items: value.items.filter((item) => item.kind === kind), at: Date.now() })))
      .catch((error) => setLists(key, reconcile({ error: errorMessage(error), at: Date.now() })))
      .finally(() => {
        if (listRequests.get(key) !== request) return
        listRequests.delete(key)
        setListsLoading(key, false)
      })
    listRequests.set(key, request)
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
      actions: [{ label: "Open", run: () => state.openPull(job) }],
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
        if (data.scope === "inbox" || data.scope === "pull") {
          void loadInbox()
          for (const key of Object.keys(lists)) setLists(key, "at", 0)
        }
        if (data.repo && data.number) bump(itemKey({ repo: data.repo, number: data.number }))
        if (data.directory) void loadBranch(data.directory, true)
        else if (data.scope === "pull") for (const directory of Object.keys(branches)) void loadBranch(directory, true)
        if (data.scope === "settings") void loadSettings()
        if (data.scope === "repos") {
          void loadRepositories(true)
          void loadSessions(true)
        }
        if (data.scope === "sessions") void loadSessions(true)
      })
      const offJobs = rpc.events.on("agentMerge", (event) => onJob(event.data.job))
      // An agent's tool showed a page in its session's panel, or prepared a session for the user to send.
      const offOpen = rpc.events.on("open", (event) => onOpen(event.data))
      const offPrepared = rpc.events.on("prepared", (event) => onPrepared(event.data))
      onCleanup(() => {
        offChanged()
        offJobs()
        offOpen()
        offPrepared()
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

  /**
   * Where the panel is, and where it has been, for each session: switching sessions switches pages, as the Copilot app
   * does. With no session on screen, in the dialog, the window has a history of its own.
   */
  const navKey = () => ctx.sessions.current()?.id ?? "window"
  const [histories, setHistories] = createSignal<Record<string, History>>({})

  /** Where a session's panel starts: its branch's pull request, else what it was started from, else its repository. */
  const homeOf = (key: string): Route => {
    const entry = sessions().find((session) => session.id === key)
    if (!entry?.repo) return HOME
    const pull = entry.branch ? branchPulls()[branchKey(entry.repo, entry.branch)] : undefined
    if (pull) return { page: "pull", repo: pull.repo, number: pull.number }
    if (entry.item) return { page: entry.item.kind === "issue" ? "issue" : "pull", repo: entry.repo, number: entry.item.number }
    return { page: "repo", repo: entry.repo }
  }

  /** Histories read back from the window's storage, read once each. */
  const restored = new Map<string, History | undefined>()
  /** A session's history: the one it has, else the one kept with the window, else a fresh one at its own page. */
  const historyOf = (key: string): History => {
    const known = histories()[key]
    if (known) return known
    if (!restored.has(key)) {
      const saved = kept(`gha.nav:${key}`)
      restored.set(key, saved ? decode(saved) : undefined)
    }
    return restored.get(key) ?? { entries: [homeOf(key)], index: 0 }
  }

  /** Every move is written down, so a panel that is set up again opens where it was. */
  const moveIn = (key: string, step: (value: History) => History) => {
    const next = step(historyOf(key))
    setHistories((all) => ({ ...all, [key]: next }))
    keep(`gha.nav:${key}`, encode(next))
  }
  const move = (step: (value: History) => History) => moveIn(navKey(), step)

  /**
   * A session shows a page of its own: one left on another repository's page, or on home, goes back to the session's
   * own page when you come to it, with the other page one step back. Chats, which have no repository, keep any page.
   */
  const showOwnPage = (key: string) => {
    const repo = sessions().find((session) => session.id === key)?.repo
    if (!repo) return
    const home = homeOf(key)
    const route = currentRoute(historyOf(key))
    if (route.page !== "home" && (route.repo === repo || ("repo" in home && route.repo === home.repo))) return
    moveIn(key, (value) => visit(value, home))
  }
  /** Changes when you come to a session, and once more when the list first knows its repository; not on refreshes. */
  const arrival = createMemo(() => `${navKey()}\n${sessions().find((session) => session.id === navKey())?.repo ?? ""}`)
  createEffect(on(arrival, () => untrack(() => showOwnPage(navKey()))))
  const nav = {
    route: () => currentRoute(historyOf(navKey())),
    go: (route: Route) => move((value) => visit(value, route)),
    replace: (route: Route) => move((value) => replace(value, route)),
    back: () => move(back),
    forward: () => move(forward),
    canBack: () => canBack(historyOf(navKey())),
    canForward: () => canForward(historyOf(navKey())),
  }

  /** What the home page shows. It lives here so it is the same when the page comes back, in this session or another. */
  const view = remembered("gha.hub.view")
  const [hub, setHub] = createStore({
    view: (view === "pulls" || view === "issues" ? view : "sessions") as "sessions" | "pulls" | "issues",
    filter: "",
    pull: { active: remembered("gha.hub.pull.view"), text: "", found: undefined as ListView | undefined },
    issue: { active: remembered("gha.hub.issue.view"), text: "", found: undefined as ListView | undefined },
  })

  /** The last value each page loaded, so a page you come back to shows at once while it loads again. */
  const pages = new Map<string, unknown>()
  /** Whether timelines show only what people said, leaving out commits and events. */
  const [talk, showTalk] = createSignal(remembered("gha.timeline") === "talk")
  /** Titles the lists have shown, by `owner/name#number`. */
  const listed = new Map<string, string>()

  const sessionRef = (sessionID: string) =>
    ctx.tabs.list().find((tab) => tab.session?.id === sessionID)?.session ??
    ctx.sessions.list().find((session) => session.id === sessionID)

  /** Shows a session, with the GitHub panel beside it: the page you were on stays with you. */
  const openSession = (sessionID: string) => {
    state.closeBrowser?.()
    ctx.tabs.open({ server: SERVER, id: sessionID }, { focus: true })
    showOwnPage(sessionID)
    openTab("work", sessionID)
  }

  const pending = new Set<ReturnType<typeof setTimeout>>()
  onCleanup(() => pending.forEach(clearTimeout))

  /**
   * Puts text in a session's composer, for the user to edit and send, once that session is the one on screen. The
   * composer belongs to the screen and follows whichever session is routed, so it is only written while it shows this one.
   */
  const fillComposer = (sessionID: string, text: string, tries = 40) => {
    const screen = ctx.sessions.current()?.id === sessionID ? ctx.screen.current() : undefined
    if (screen) return screen.composer.setText(text)
    if (tries > 0) {
      const timer = setTimeout(() => (pending.delete(timer), fillComposer(sessionID, text, tries - 1)), 250)
      return void pending.add(timer)
    }
    ctx.toast.show({
      variant: "error",
      title: "Couldn't fill in the prompt",
      description: "The session didn't come on screen in time. Copy the prompt and paste it there.",
      actions: [{ label: "Copy prompt", run: () => void ctx.system.copy(text) }],
    })
  }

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
    repositories,
    repositoriesLoading,
    repositoriesError,
    loadRepositories,
    repoItems,
    loadRepoItems,
    sessions,
    sessionsLoading,
    loadSessions,
    repoResults,
    repoSearching,
    repoSearchError,
    searchRepositories,
    lists,
    listLoading: (key: string) => !!listsLoading[key],
    loadList,
    jobs,
    loadJobs,
    settings,
    setSettings,
    loadSettings,
    branchPulls,
    loadBranchPulls,
    /** Whether a repository is in the list: added, or with sessions, and not removed. */
    inList: (repo: string) => {
      // Settings from a server part older than the panel may lack the lists.
      const value = settings()
      if (value?.removed?.includes(repo)) return false
      return !!value?.pinned?.includes(repo) || sessions().some((session) => session.repo === repo)
    },
    versions,
    bump,
    titles,
    setTitles,
    sessionRef,
    openSession,
    fillComposer,
    openTab,
    nav,
    /** Goes to a page in another session's panel, without leaving the one on screen. */
    goIn: (sessionID: string, route: Route) => moveIn(sessionID, (value) => visit(value, route)),
    hub,
    setHub,
    pages,
    openPull: (ref: ItemRef & { title?: string }) => {
      if (ref.title) listed.set(itemKey(ref), ref.title)
      open({ page: "pull", repo: ref.repo, number: ref.number })
    },
    openIssue: (ref: ItemRef & { title?: string }) => {
      if (ref.title) listed.set(itemKey(ref), ref.title)
      open({ page: "issue", repo: ref.repo, number: ref.number })
    },
    talk,
    setTalk: (only: boolean) => {
      showTalk(only)
      remember("gha.timeline", only ? "talk" : "all")
    },
    /** The title a list showed for a pull request or issue, for its page to show while the page itself loads. */
    titleOf: (ref: ItemRef) => listed.get(itemKey(ref)),
    open: (route: Route) => open(route),
    /** Opens a pull request or issue as a tab of its own in the side panel, next to the GitHub tab. */
    popOut: (route: Route) => {
      if (route.page === "pull") state.openTab(pullTabId(route))
      if (route.page === "issue") state.openTab(issueTabId(route))
    },
    openWork: () => openWork(),
    fallback: undefined as undefined | (() => void),
    closeBrowser: undefined as undefined | (() => void),
  }

  /** A page an agent's tool asked for: it shows in that session's panel, which comes up if the session is on screen. */
  function onOpen(event: OpenEvent) {
    state.goIn(event.sessionID, event.route)
    if (ctx.sessions.current()?.id === event.sessionID) openWork()
  }

  /** Prompts of sessions an agent's tool prepared, waiting for each session to come on screen. */
  const [waiting, setWaiting] = createSignal<Record<string, string>>({})

  /** A session an agent's tool prepared: its panel opens on its page, and its message box gets the prompt once it shows. */
  function onPrepared(event: PreparedEvent) {
    state.goIn(event.sessionID, event.route)
    setWaiting((all) => ({ ...all, [event.sessionID]: event.prompt }))
    void loadSessions(true)
    ctx.toast.show({
      variant: "success",
      title: `An agent prepared “${event.title}”`,
      description: "Its prompt waits in its message box: nothing has been sent.",
      actions: [{ label: "Open session", run: () => openSession(event.sessionID) }],
    })
  }

  createEffect(() => {
    const id = ctx.sessions.current()?.id
    const prompt = id ? waiting()[id] : undefined
    if (!id || prompt === undefined) return
    setWaiting((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)))
    fillComposer(id, prompt)
  })

  /** Goes to a page and shows the GitHub panel, wherever the request came from. */
  function open(route: Route) {
    nav.go(route)
    openWork()
  }

  /** Shows the GitHub panel: in the session's side panel, or in a dialog when no session is open. */
  function openWork() {
    if (!state.openTab("work")) state.fallback?.()
  }

  current = state
  void loadJobs()
  void loadSettings()
  return state
}
