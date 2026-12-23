import { errorMessage } from "../shared/errors"
import type {
  AgentMergeEvent,
  AgentMergeJob,
  BranchPull,
  BranchStatus,
  ChangedEvent,
  Inbox,
  Item,
  ItemRef,
  RepoEntry,
  RepoOverview,
  Repositories,
  SessionEntry,
  Settings,
  OpenEvent,
  PreparedEvent,
} from "../shared/types"
import { branchKey, itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS } from "../shared/format"
import { client } from "./client"
import { changed, clearText, later, record, services, signal } from "./kit"
import { countBackground, type Background, type ListView, type LiveSession } from "./model"
import { back, canBack, canForward, current as currentRoute, decode, encode, forward, HOME, replace, visit, type History, type Route } from "./nav"
import { keep, kept, remember, remembered } from "./remember"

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

/** Minutes a branch or a list of pull requests may be old before it is read again, and how often what is on screen is. */
const MINUTE = 60_000

/** Runs `run` every so many seconds, for as long as the panel's code is loaded. */
function every(seconds: number, run: () => void) {
  task.delay(seconds, () => {
    run()
    every(seconds, run)
  })
}

export function createState() {
  const { Dialog, Layout, Notifications, Server, Sessions, System, Tabs, Toast, Composer } = services()
  const rpc = client()
  const gh = () => rpc

  const [inbox, setInbox] = signal<Inbox>()
  const [inboxLoading, setInboxLoading] = signal(false)
  const [inboxError, setInboxError] = signal<string>()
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

  const branches = record<BranchStatus & { at: number }>()
  const branchRequests = new Map<string, Promise<void>>()

  const loadBranch = (directory: string, refresh = false) => {
    const pending = branchRequests.get(directory)
    if (pending && !refresh) return pending
    const request = gh()
      .branch({ directory, refresh })
      .then((value) => branches.set(directory, { ...value, at: Date.now() }))
      .catch((error) => branches.set(directory, { directory, error: errorMessage(error), at: Date.now() }))
      .finally(() => {
        if (branchRequests.get(directory) === request) branchRequests.delete(directory)
      })
    branchRequests.set(directory, request)
    return request
  }

  /** The branch status of a folder, loading it when missing or older than a minute. Safe to call while rendering. */
  const branch = (directory: string | undefined) => {
    if (!directory) return undefined
    const value = branches.get(directory)
    if ((!value || Date.now() - value.at > MINUTE) && !branchRequests.has(directory)) later(() => void loadBranch(directory))
    return value
  }

  const repos = record<(RepoOverview & { at: number }) | { error: string; at: number }>()
  const repoRequests = new Map<string, Promise<void>>()

  const loadRepo = (directory: string, refresh = false) => {
    const pending = repoRequests.get(directory)
    if (pending && !refresh) return pending
    const request = gh()
      .repository({ directory, refresh })
      .then((value) => repos.set(directory, { ...value, at: Date.now() }))
      .catch((error) => repos.set(directory, { error: errorMessage(error), at: Date.now() }))
      .finally(() => {
        if (repoRequests.get(directory) === request) repoRequests.delete(directory)
      })
    repoRequests.set(directory, request)
    return request
  }

  const [repositories, setRepositories] = signal<Repositories>()
  const [repositoriesLoading, setRepositoriesLoading] = signal(false)
  const [repositoriesError, setRepositoriesError] = signal<string>()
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

  const [sessions, setSessions] = signal<SessionEntry[]>([])
  const [sessionsLoading, setSessionsLoading] = signal(false)
  let sessionsRequest: Promise<void> | undefined
  /** The session list has been asked for, so it is kept up to date from then on. */
  let loaded = false

  /** The newest pull request of each session's branch, by `repo\nbranch`, from the server's lookup. */
  const found = record<BranchPull>()
  /**
   * The pull request of each session's branch: your open pull requests from the inbox while the lookup has not
   * answered, and what the lookup found, in any state, once it has.
   */
  const branchPulls = () => {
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
    return { ...pulls, ...found.all() }
  }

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
      .then((value) => found.replace(value.pulls))
      .catch(() => undefined)
  }

  /**
   * The background jobs still running, by session: OpenCode ends an agent's run, and calls its session idle, while a
   * shell or a subagent the agent started goes on. The app lists them only for the session on screen, so the panel
   * reads them from the server, and hears of each one that starts or ends.
   */
  const running = record<Record<string, string>>()
  const loadRunning = async () => {
    const response = await Server.RequestAsync<{ data?: RunningJob[] }>("GET", "/api/experimental/job?status=running")
    // A server without the list, or one that is starting: the rows go by what else is known.
    if (!response.ok || !Array.isArray(response.json?.data)) return
    const all: Record<string, Record<string, string>> = {}
    for (const job of response.json.data) if (job.sessionID) (all[job.sessionID] ??= {})[job.id] = job.kind
    running.replace(all)
  }
  const onRunning = (job: RunningJob | undefined) => {
    if (!job?.sessionID) return
    const jobs = { ...running.get(job.sessionID) }
    if (job.status === "running") jobs[job.id] = job.kind
    else delete jobs[job.id]
    running.set(job.sessionID, Object.keys(jobs).length ? jobs : undefined)
  }
  const background = (sessionID: string): Background | undefined =>
    countBackground(Object.values(running.get(sessionID) ?? {}).map((kind) => ({ kind })))

  /** What the app says a session is doing now. */
  const live = (sessionID: string): LiveSession => {
    const status = Sessions.Get(sessionID)?.status
    return {
      current: Sessions.Routed()?.id === sessionID,
      running: status === "busy",
      approval: status === "waiting-permission",
      question: status === "waiting-question",
      background: background(sessionID),
    }
  }

  const loadSessions = (refresh = false) => {
    if (sessionsRequest && !refresh) return sessionsRequest
    loaded = true
    setSessionsLoading(true)
    const request = gh()
      .sessions({})
      .then((value) => {
        setSessions(value.sessions)
        arrive()
        void loadRunning()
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

  const [repoResults, setRepoResults] = signal<RepoEntry[]>()
  const [repoSearching, setRepoSearching] = signal(false)
  const [repoSearchError, setRepoSearchError] = signal<string>()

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
  const lists = record<{ items: Item[]; at: number } | { error: string; at: number }>()
  const listsLoading = record<boolean>()
  const listRequests = new Map<string, Promise<void>>()

  const loadList = (kind: "pull" | "issue", view: ListView, refresh = false) => {
    const key = `${kind}/${view.id}`
    const pending = listRequests.get(key)
    if (pending && !refresh) return pending
    listsLoading.set(key, true)
    const request = gh()
      .search({ query: view.query, repo: view.repo })
      .then((value) => lists.set(key, { items: value.items.filter((item) => item.kind === kind), at: Date.now() }))
      .catch((error) => lists.set(key, { error: errorMessage(error), at: Date.now() }))
      .finally(() => {
        if (listRequests.get(key) !== request) return
        listRequests.delete(key)
        listsLoading.set(key, undefined)
      })
    listRequests.set(key, request)
    return request
  }

  const jobs = record<AgentMergeJob>()
  const loadJobs = () =>
    gh()
      .agentMergeJobs({})
      .then((value) => jobs.replace(Object.fromEntries(value.jobs.map((job) => [itemKey(job), job]))))
      .catch(() => undefined)

  const [settings, setSettings] = signal<Settings>()
  const loadSettings = () =>
    gh()
      .settings({})
      .then(setSettings)
      .catch(() => undefined)

  /** Bumped when a pull request or issue changes, so open views reload it. */
  const versions = record<number>()
  const bump = (key: string) => versions.set(key, (versions.get(key) ?? 0) + 1)

  const titles = record<string>()

  const notified = new Map<string, string>()
  const onJob = (job: AgentMergeJob) => {
    const key = itemKey(job)
    jobs.set(key, job.status === "stopped" ? undefined : job)
    if (job.directory) void loadBranch(job.directory, true)
    bump(key)
    if (notified.get(key) === job.status) return
    notified.set(key, job.status)
    if (job.status !== "merged" && job.status !== "blocked") return
    const title = job.status === "merged" ? `Merged #${job.number}` : `Agent Merge needs attention on #${job.number}`
    Toast.Show({
      variant: job.status === "merged" ? "success" : "error",
      title,
      description: job.status === "merged" ? job.title : job.detail,
      icon: job.status === "merged" ? "github-app:merged" : "github-app:agent",
      actions: [{ label: "Open", run: () => state.openPull(job) }],
    })
    Notifications.Notify({
      title,
      body: job.status === "merged" ? job.title : `${AGENT_MERGE_LABELS[job.status]}: ${job.detail}`,
      variant: job.status === "merged" ? "default" : "error",
      sessionId: job.sessionID,
      id: `github-app:${key}:${job.status}:${job.updatedAt}`,
    })
  }

  const onChanged = (data: ChangedEvent) => {
    if (data.scope === "inbox" || data.scope === "pull") {
      void loadInbox()
      for (const [key, value] of Object.entries(lists.all())) lists.set(key, { ...value, at: 0 })
    }
    if (data.repo && data.number) bump(itemKey({ repo: data.repo, number: data.number }))
    if (data.directory) void loadBranch(data.directory, true)
    else if (data.scope === "pull") for (const directory of Object.keys(branches.all())) void loadBranch(directory, true)
    if (data.scope === "settings") void loadSettings()
    if (data.scope === "repos") {
      void loadRepositories(true)
      void loadSessions(true)
    }
    if (data.scope === "sessions") void loadSessions(true)
  }

  Server.OnEvent("rpc.github-app.").Connect((event) => {
    const name = event.type.slice("rpc.github-app.".length)
    if (name === "changed") onChanged(event.data as ChangedEvent)
    else if (name === "agentMerge") onJob((event.data as AgentMergeEvent).job)
    // An agent's tool showed a page in its session's panel, or prepared a session for the user to send.
    else if (name === "open") onOpen(event.data as OpenEvent)
    else if (name === "prepared") onPrepared(event.data as PreparedEvent)
  })
  Server.OnEvent("experimental.job.updated").Connect((event) => onRunning((event.data as { info?: RunningJob } | undefined)?.info))
  // While the app was not connected, sessions and jobs went on without it.
  Server.Connected.Connect((up) => {
    if (up) void loadSessions(true)
  })

  /**
   * Where the panel is, and where it has been, for each session: switching sessions switches pages, as the Copilot app
   * does. With no session on screen, in the dialog, the window has a history of its own.
   */
  const navKey = () => Sessions.Routed()?.id ?? "window"
  const histories = record<History>()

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
    const known = histories.get(key)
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
    histories.set(key, next)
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
  let arrival = ""
  const arrive = () => {
    const now = `${navKey()}\n${sessions().find((session) => session.id === navKey())?.repo ?? ""}`
    if (now === arrival) return
    arrival = now
    showOwnPage(navKey())
  }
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
  const hub: Hub = {
    view: view === "pulls" || view === "issues" ? view : "sessions",
    filter: "",
    pull: { active: remembered("gha.hub.pull.view") },
    issue: { active: remembered("gha.hub.issue.view") },
  }
  const setHub = (patch: Partial<Hub>) => {
    Object.assign(hub, patch)
    changed()
  }

  /** The last value each page loaded, so a page you come back to shows at once while it loads again. */
  const pages = new Map<string, unknown>()
  /** Whether timelines show only what people said, leaving out commits and events. */
  const [talk, showTalk] = signal(remembered("gha.timeline") === "talk")
  /** Titles the lists have shown, by `owner/name#number`. */
  const listed = new Map<string, string>()

  /** Shows a session, with the GitHub panel beside it: the page you were on stays with you. */
  const openSession = (sessionID: string) => {
    if (Dialog.IsOpen("browser")) Dialog.Close()
    Tabs.Open({ sessionId: sessionID, focus: true })
    showOwnPage(sessionID)
    openTab("work", sessionID)
  }

  /**
   * Puts text in a session's composer, for the user to edit and send, once that session is the one on screen. The
   * composer belongs to the screen and follows whichever session is routed, so it is only written while it shows this one.
   */
  const fillComposer = (sessionID: string, text: string, tries = 40) => {
    if (Sessions.Routed()?.id === sessionID && Composer.Active()) return Composer.SetText(text)
    if (tries > 0) return void task.delay(0.25, () => fillComposer(sessionID, text, tries - 1))
    Toast.Show({
      variant: "error",
      title: "Couldn't fill in the prompt",
      description: "The session didn't come on screen in time. Copy the prompt and paste it there.",
      actions: [{ label: "Copy prompt", run: () => System.CopyText(text) }],
    })
  }

  /** Opens a panel tab in a session, the one on screen by default. Says whether there is one to open it in. */
  const openTab = (instance: string, sessionID?: string) => {
    const session = sessionID ?? Sessions.Routed()?.id
    if (!session) return false
    const show = () => Layout.OpenPanel("github", { sessionId: session, instance, mode: "select" })
    if (session === Sessions.Routed()?.id) show()
    else waitFor(session, show)
    return true
  }

  /** Runs `run` once a session that was just opened is the one on screen, or three seconds on at the latest. */
  const waitFor = (sessionID: string, run: () => void, tries = 12) => {
    if (tries <= 0 || Sessions.Routed()?.id === sessionID) return run()
    task.delay(0.25, () => waitFor(sessionID, run, tries - 1))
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
    sessions,
    live,
    sessionsLoading,
    loadSessions,
    repoResults,
    repoSearching,
    repoSearchError,
    searchRepositories,
    lists,
    listLoading: (key: string) => !!listsLoading.get(key),
    loadList,
    /** Loads a list a page is drawing without having it. */
    wantList: (kind: "pull" | "issue", view: ListView) => {
      if (!listRequests.has(`${kind}/${view.id}`)) later(() => void loadList(kind, view))
    },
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
    openSession,
    fillComposer,
    openTab,
    nav,
    /** Goes to a page in another session's panel, without leaving the one on screen. */
    goIn: (sessionID: string, route: Route) => moveIn(sessionID, (value) => visit(value, route)),
    hub,
    setHub,
    /** Empties the filter of the session list, and the field it is typed in. */
    clearFilter: () => {
      clearText("list:filter")
      setHub({ filter: "" })
    },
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
    /** Runs when a session, or none, comes on screen. */
    arrive,
  }

  /** A page an agent's tool asked for: it shows in that session's panel, which comes up if the session is on screen. */
  function onOpen(event: OpenEvent) {
    state.goIn(event.sessionID, event.route)
    if (Sessions.Routed()?.id === event.sessionID) openWork()
  }

  /** Prompts of sessions an agent's tool prepared, waiting for each session to come on screen. */
  const [waiting, setWaiting] = signal<Record<string, string>>({})

  /** A session an agent's tool prepared: its panel opens on its page, and its message box gets the prompt once it shows. */
  function onPrepared(event: PreparedEvent) {
    state.goIn(event.sessionID, event.route)
    setWaiting((all) => ({ ...all, [event.sessionID]: event.prompt }))
    deliver()
    void loadSessions(true)
    Toast.Show({
      variant: "success",
      title: `An agent prepared “${event.title}”`,
      description: "Its prompt waits in its message box: nothing has been sent.",
      actions: [{ label: "Open session", run: () => openSession(event.sessionID) }],
    })
  }

  const deliver = () => {
    const id = Sessions.Routed()?.id
    const prompt = id ? waiting()[id] : undefined
    if (!id || prompt === undefined) return
    setWaiting((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)))
    fillComposer(id, prompt)
  }

  /** Goes to a page and shows the GitHub panel, wherever the request came from. */
  function open(route: Route) {
    nav.go(route)
    openWork()
  }

  /** Shows the GitHub panel: in the session's side panel, or in a dialog when no session is open. */
  function openWork() {
    if (!openTab("work")) Dialog.Open("browser")
  }

  current = state

  const routed = () => {
    arrive()
    deliver()
    const directory = Sessions.Routed()?.directory
    if (directory) void loadBranch(directory)
    changed()
  }
  Sessions.RoutedChanged.Connect(routed)

  // A session that starts, stops, asks or comes on screen changes what the server knows of it, such as when it was
  // last looked at: the list asks again shortly after. The app tells of a session at every word its agent writes, so
  // only a new state counts.
  const states = new Map<string, string | undefined>()
  let soon: TaskHandle | undefined
  const reload = () => {
    if (!loaded) return
    if (soon) task.cancel(soon)
    soon = task.delay(1.5, () => void loadSessions(true))
  }
  Sessions.Changed.Connect((session) => {
    const now = `${session.status}\n${session.title}`
    if (states.get(session.id) === now) return
    states.set(session.id, now)
    changed()
    reload()
  })
  Sessions.RoutedChanged.Connect(reload)

  every(90, () => {
    const directory = Sessions.Routed()?.directory
    if (directory) void loadBranch(directory, true)
  })
  // Pull requests change on GitHub, and times go by.
  every(60, () => {
    if (loaded) void loadBranchPulls()
    changed()
  })
  // GitHub is asked for your work once the app has settled, then every five minutes, for the count in the title bar.
  task.delay(4, () => void loadInbox())
  every(300, () => {
    if (inbox()) void loadInbox()
  })

  routed()
  void loadJobs()
  void loadSettings()
  return state
}

/** A background job as OpenCode's server tells of it. */
type RunningJob = { id: string; kind: string; sessionID?: string; status: string }

/** A list of the home page: which one is chosen, and the search typed into its box, one more list next to the fixed ones. */
type HubList = { active?: string; found?: ListView }
type Hub = { view: "sessions" | "pulls" | "issues"; filter: string; pull: HubList; issue: HubList }
