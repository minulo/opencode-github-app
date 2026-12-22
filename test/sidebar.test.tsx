import { render } from "solid-js/web"
import { afterEach, describe, expect, test, vi } from "vitest"
import { Frame } from "../src/gui/frame"
import { Sidebar } from "../src/gui/sidebar"
import { createState } from "../src/gui/state"
import { relist, relistAll } from "../src/server/listing"
import type { BranchPull, RepoEntry, Repositories, SessionEntry, Settings } from "../src/shared/types"
import { button, host, panelFrame, until, type Live } from "./host"

const holder = vi.hoisted(() => ({ ctx: undefined as unknown, panel: undefined as unknown }))

// The panel's components ask the host for their context and for where they are shown. Here the stand-ins answer.
// Without a frame, usePanel throws, as the host's does outside a panel render.
vi.mock("@opencode/plugin/gui", async (original) => ({
  ...(await original<object>()),
  usePlugin: () => holder.ctx,
  usePanel: () => {
    if (!holder.panel) throw new Error("usePanel must run inside a panel render")
    return holder.panel
  },
}))

type Handler = (input: never) => unknown

const repo = (name: string, fields: Partial<RepoEntry> = {}): RepoEntry => ({
  repo: name,
  url: `https://github.com/${name}`,
  isPrivate: false,
  isFork: false,
  isArchived: false,
  sources: ["contributed"],
  pinned: false,
  sessions: 0,
  ...fields,
})

const repositories: Repositories = {
  viewer: "mona",
  accessible: 3,
  complete: true,
  fetchedAt: Date.now(),
  repos: [
    repo("acme/app", { local: { directory: "/Users/m/Code/app", branch: "main" }, sessions: 3 }),
    repo("acme/docs"),
    repo("acme/site", { local: { directory: "/Users/m/Code/site", branch: "main" } }),
  ],
}

const SETTINGS: Settings = {
  searchRoots: ["~/Code"],
  cloneRoot: "~/Code",
  branchPrefix: "issue-",
  sessionAgent: "build",
  pollSeconds: 60,
  mergeMethod: "squash",
  maxAttempts: 5,
  deleteBranch: true,
  pinned: [],
  removed: [],
  chatsFolder: "~/OpenCode Chats",
  views: [],
}

const entry = (id: string, fields: Partial<SessionEntry>): SessionEntry => ({
  id,
  title: id,
  directory: `/work/${id}`,
  status: "idle",
  worktree: false,
  createdAt: 1,
  updatedAt: 1,
  ...fields,
})

/** One session of each kind: working, finished while away, failed, and a chat looked at since it finished. */
const SESSIONS = [
  entry("ses_work", { title: "Retry uploads", repo: "acme/app", branch: "retry-upload", worktree: true, status: "running", updatedAt: 50 }),
  entry("ses_done", { title: "Fix #3", repo: "acme/app", branch: "issue-3-uploads", worktree: true, idleAt: 40, viewedAt: 10, updatedAt: 40 }),
  entry("ses_failed", { title: "Spike", repo: "acme/app", branch: "spike", outcome: "failed", idleAt: 30, viewedAt: 35, updatedAt: 30 }),
  entry("ses_chat", { title: "What does the limiter do?", directory: "/Users/m/OpenCode Chats", idleAt: 20, viewedAt: 25, updatedAt: 20 }),
]

const PULLS: Record<string, BranchPull> = {
  "acme/app\nretry-upload": {
    repo: "acme/app",
    number: 7,
    title: "Retry the upload when the connection drops",
    url: "https://github.com/acme/app/pull/7",
    state: "OPEN",
    isDraft: false,
    checks: "failure",
  },
  "acme/app\nissue-3-uploads": {
    repo: "acme/app",
    number: 9,
    title: "Give up later",
    url: "https://github.com/acme/app/pull/9",
    state: "MERGED",
    isDraft: false,
    checks: "success",
  },
}

/** The plugin's server part, holding which sessions are archived and which repositories are in the list. */
function server(all: SessionEntry[] = SESSIONS, archivedAtStart: string[] = []) {
  const archived = new Set(archivedAtStart)
  let settings = SETTINGS
  return {
    status: () => ({ ok: true, user: "mona" }),
    settings: () => settings,
    agentMergeJobs: () => ({ jobs: [] }),
    inbox: () => ({ viewer: "mona", reviewRequests: [], pulls: [], issues: [], links: {}, fetchedAt: Date.now() }),
    repositories: () => repositories,
    search: () => ({ items: [] }),
    sessions: (input: { archived?: boolean }) => ({ sessions: all.filter((session) => archived.has(session.id) === !!input.archived) }),
    sessionPulls: () => ({ pulls: PULLS }),
    archiveSession: (input: { sessionID: string; archived: boolean }) => {
      if (input.archived) archived.add(input.sessionID)
      else archived.delete(input.sessionID)
      return {}
    },
    listRepo: (input: { repo: string; listed: boolean }) => (settings = { ...settings, ...relist(settings, input.repo, input.listed) }),
    listRepos: (input: { repos: string[]; listed: boolean }) => (settings = { ...settings, ...relistAll(settings, input.repos, input.listed) }),
    addFolder: (input: { directory: string }) => ({ repo: "acme/tool", directory: input.directory }),
  }
}

let dispose: (() => void) | undefined

afterEach(() => {
  dispose?.()
  dispose = undefined
  holder.panel = undefined
  document.body.replaceChildren()
})

/** The session list on its own, or with `frame` the whole panel as the host shows it in `panel`. */
function mount(options: { frame?: boolean; panel?: ReturnType<typeof panelFrame>; live?: Live; handlers?: Record<string, Handler>; route?: string } = {}) {
  localStorage.clear()
  const fake = host({ ...(server() as Record<string, Handler>), ...options.handlers }, { live: options.live })
  holder.ctx = fake.ctx
  holder.panel = options.panel
  if (options.route) fake.route(options.route)
  const container = document.createElement("div")
  document.body.append(container)
  let state!: ReturnType<typeof createState>
  dispose = render(() => {
    state = createState(fake.ctx as never)
    return options.frame ? <Frame /> : <Sidebar />
  }, container)
  const row = (title: string) =>
    [...container.querySelectorAll<HTMLElement>(".gha-session-row")].find((element) => element.querySelector(".gha-row-title")?.textContent === title)
  const glyph = (title: string) => row(title)?.querySelector(".gha-state")?.getAttribute("title")
  const called = (method: string) => fake.calls.filter((call) => call.method === method).map((call) => call.input)
  const tabs = () => [...container.querySelectorAll(".gha-hub-tab")].map((tab) => tab.textContent)
  const dialog = (title: string) => document.querySelector<HTMLElement>(`[role="dialog"][aria-label="${title}"]`)
  return { ...fake, container, state: () => state, row, glyph, called, tabs, dialog }
}

describe("the session list", () => {
  test("each row shows what its agent is doing, and its branch's pull request with its checks", async () => {
    const { row, glyph } = mount()
    await until(() => row("Retry uploads")?.querySelector(".gha-pull-chip"))

    expect(glyph("Retry uploads")).toBe("Working")
    expect(glyph("Fix #3")).toBe("Finished while you were away")
    expect(glyph("Spike")).toBe("Failed")
    expect(glyph("What does the limiter do?")).toBe("Idle")
    expect(row("Retry uploads")!.querySelector(".gha-pull-chip")!.getAttribute("title")).toBe("Pull request #7 is open. Checks failing. Branch retry-upload.")
    expect(row("Fix #3")!.querySelector(".gha-pull-chip")!.getAttribute("title")).toBe("Pull request #9 is merged. Checks passed. Branch issue-3-uploads.")
    expect(row("Spike")!.querySelector(".gha-pull-chip")).toBeNull()
  })

  test("a session on its repository's default branch, on no branch, or in no repository gets no pull request", async () => {
    const sessions = [
      entry("ses_main", { title: "On main", repo: "acme/app", branch: "main", updatedAt: 9 }),
      entry("ses_trunk", { title: "On trunk", repo: "acme/site", branch: "trunk", updatedAt: 8 }),
      entry("ses_none", { title: "No branch", repo: "acme/app", updatedAt: 7 }),
      entry("ses_chat2", { title: "A chat", updatedAt: 6 }),
      entry("ses_feature", { title: "Feature", repo: "acme/app", branch: "feature", updatedAt: 5 }),
    ]
    // GitHub has a pull request for every branch it is asked about, including someone's from their fork's trunk.
    const any = (input: { heads: Array<{ repo: string; branch: string }> }) => ({
      pulls: Object.fromEntries(
        input.heads.map((head, index) => [
          `${head.repo}\n${head.branch}`,
          { repo: head.repo, number: 100 + index, title: head.branch, url: "", state: "OPEN", isDraft: false, checks: "none" },
        ]),
      ),
    })
    const catalog = { ...repositories, repos: [repo("acme/app", { defaultBranch: "main" }), repo("acme/site", { defaultBranch: "trunk" })] }
    // The catalog answers after the sessions, as it can in the app.
    const later = () => new Promise((resolve) => setTimeout(() => resolve(catalog), 100))
    const { row, called } = mount({ handlers: { ...(server(sessions) as Record<string, Handler>), sessionPulls: any as Handler, repositories: later } })

    await until(() => row("Feature")?.querySelector(".gha-pull-chip"))
    await until(() => called("repositories").length && !row("On trunk")?.querySelector(".gha-pull-chip"))
    await new Promise((resolve) => setTimeout(resolve, 150))

    expect(row("On trunk")!.querySelector(".gha-pull-chip")).toBeNull()
    for (const title of ["On main", "No branch", "A chat"]) expect(row(title)!.querySelector(".gha-pull-chip")).toBeNull()
    const asked = called("sessionPulls").flatMap((input) => (input as { heads: Array<{ branch: string }> }).heads.map((head) => head.branch))
    expect(asked).not.toContain("main")
    expect(asked).toContain("feature")
  })

  test("what the app knows right now comes first: an approval or a question shows at once", async () => {
    const { row, glyph, setLive } = mount({ live: { running: [], approval: ["ses_failed"], question: ["ses_chat"] }, route: "ses_done" })
    await until(() => row("Spike"))

    expect(glyph("Spike")).toBe("Needs your approval")
    expect(glyph("What does the limiter do?")).toBe("Asked you a question")
    // The session on screen has been seen, whatever the server last recorded.
    expect(glyph("Fix #3")).toBe("Idle")
    expect(row("Fix #3")!.getAttribute("aria-current")).toBe("true")

    setLive("question", [])

    expect(glyph("What does the limiter do?")).toBe("Idle")
  })

  test("a session that left a shell running in the background says so, though OpenCode calls it idle", async () => {
    // The agent's run has ended, so the session is not among the running ones. Its shell goes on, as a job.
    const shell = { kind: "shell" as const, id: "job_1", sessionID: "ses_chat", status: "running" as const, time: { started: 30 }, shellID: "shl_1", command: "sleep 600" }
    const { row, glyph, setLive } = mount({ live: { running: [], approval: [], question: [], jobs: [shell] } })
    await until(() => row("What does the limiter do?"))

    expect(glyph("What does the limiter do?")).toBe("Running 1 shell in the background")

    setLive("jobs", [])

    expect(glyph("What does the limiter do?")).toBe("Idle")
  })

  test("the session on screen goes by the tasks OpenCode shows above its composer, counted once", async () => {
    const shell = { kind: "shell" as const, id: "job_1", sessionID: "ses_chat", status: "running" as const, time: { started: 30 }, shellID: "shl_1", command: "sleep 600" }
    const tasks = [
      { id: "task_1", type: "shell" as const, label: "sleep 600" },
      { id: "task_2", type: "subagent" as const, label: "Read the limiter", agent: "explore" },
    ]
    // The app's job list knows the shell only; the host's list for the session on screen is the fuller one.
    const { row, glyph, setLive } = mount({ live: { running: [], approval: [], question: [], jobs: [shell], tasks }, route: "ses_chat" })
    await until(() => row("What does the limiter do?"))

    expect(glyph("What does the limiter do?")).toBe("Running 1 shell and 1 subagent in the background")

    // With nothing above the composer yet, the job list still counts.
    setLive("tasks", [])

    expect(glyph("What does the limiter do?")).toBe("Running 1 shell in the background")
  })

  test("jobs that started before the app connected are asked for, once for each session in the list", async () => {
    const { row, jobSyncs, state } = mount({ live: { running: [], approval: [], question: [] } })
    await until(() => row("Spike"))
    // One at a time, so the app's own requests are never held up behind them.
    await until(() => jobSyncs.length === 4)

    expect([...jobSyncs].sort()).toEqual(["ses_chat", "ses_done", "ses_failed", "ses_work"])

    await state().loadSessions(true)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(jobSyncs).toHaveLength(4)
  })

  test("asking for jobs goes one session at a time, and one that fails does not stop the rest", async () => {
    const fake = mount({ live: { running: [], approval: [], question: [] } })
    const data = (fake.ctx as unknown as { servers: { get(id: string): { data: { job: { sync(id: string): Promise<void> } } } } }).servers.get("sidecar").data
    const asked: string[] = []
    let open = 0
    let most = 0
    data.job.sync = async (id) => {
      asked.push(id)
      most = Math.max(most, ++open)
      await new Promise((resolve) => setTimeout(resolve, 5))
      open -= 1
      if (asked.length === 2) throw new Error("gone")
    }

    await until(() => asked.length === 4)

    expect(most).toBe(1)
    expect([...asked].sort()).toEqual(["ses_chat", "ses_done", "ses_failed", "ses_work"])
  })

  test("a row says its state in words, unless the session is idle or done and seen", async () => {
    const sessions = [
      ...SESSIONS,
      entry("ses_stop", { title: "Halted", repo: "acme/app", branch: "halted", outcome: "interrupted", idleAt: 15, viewedAt: 16, updatedAt: 15 }),
      entry("ses_seen", { title: "Shipped", repo: "acme/app", branch: "shipped", outcome: "succeeded", idleAt: 12, viewedAt: 13, updatedAt: 12 }),
    ]
    const shell = { kind: "shell" as const, id: "job_1", sessionID: "ses_chat", status: "running" as const, time: { started: 30 }, shellID: "shl_1", command: "sleep 600" }
    const { row, glyph } = mount({ handlers: server(sessions) as Record<string, Handler>, live: { running: [], approval: [], question: [], jobs: [shell] } })
    await until(() => row("Shipped"))
    const words = (title: string) => row(title)!.querySelector(".gha-state-words")?.textContent

    expect(words("Retry uploads")).toBe("Working")
    expect(words("Fix #3")).toBe("Done")
    expect(words("Spike")).toBe("Failed")
    expect(words("What does the limiter do?")).toBe("1 shell running")
    expect(words("Halted")).toBe("Stopped")
    expect(glyph("Halted")).toBe("Stopped before it finished")
    expect(words("Shipped")).toBeUndefined()
    expect(glyph("Shipped")).toBe("Finished")
  })

  test("a pull request's chip says in words where it stands: merged, closed, draft, or how its checks are doing", async () => {
    const pull = (number: number, fields: Partial<BranchPull>): BranchPull => ({
      repo: "acme/app",
      number,
      title: `Pull ${number}`,
      url: `https://github.com/acme/app/pull/${number}`,
      state: "OPEN",
      isDraft: false,
      checks: "none",
      ...fields,
    })
    const cases: Array<[string, Partial<BranchPull>, string]> = [
      ["merged", { state: "MERGED", checks: "success" }, "#1 Merged"],
      ["closed", { state: "CLOSED", checks: "failure" }, "#2 Closed"],
      ["draft", { isDraft: true }, "#3 Draft"],
      ["draft-failing", { isDraft: true, checks: "failure" }, "#4 Draft ✗"],
      ["failing", { checks: "failure" }, "#5 ✗ Checks failing"],
      ["checking", { checks: "pending" }, "#6 ● Checks running"],
      ["passed", { checks: "success" }, "#7 ✓ Checks passed"],
      ["open", {}, "#8 Open"],
    ]
    const sessions = cases.map(([branch], index) => entry(`ses_${branch}`, { title: branch, repo: "acme/app", branch, updatedAt: 100 - index }))
    const pulls = Object.fromEntries(cases.map(([branch, fields], index) => [`acme/app\n${branch}`, pull(index + 1, fields)]))
    const { row } = mount({ handlers: { ...(server(sessions) as Record<string, Handler>), sessionPulls: (() => ({ pulls })) as Handler } })
    await until(() => row("open")?.querySelector(".gha-pull-chip"))
    const chip = (title: string) => row(title)!.querySelector(".gha-pull-chip")!.textContent!.replace(/\s+/g, " ").trim()

    for (const [branch, , text] of cases) expect(chip(branch)).toBe(text)
    // Checks that are still running are the one thing in a chip that moves.
    expect(row("checking")!.querySelector(".gha-pull-chip .gha-check-pending.gha-pulse")).not.toBeNull()
    expect(row("passed")!.querySelector(".gha-pull-chip .gha-pulse")).toBeNull()
  })

  test("only a session that finished while you were away has a title that stands out", async () => {
    const { row } = mount()
    await until(() => row("Fix #3"))

    expect(row("Fix #3")!.classList.contains("gha-row-unread")).toBe(true)
    expect(row("Retry uploads")!.classList.contains("gha-row-unread")).toBe(false)
    expect(row("What does the limiter do?")!.classList.contains("gha-row-unread")).toBe(false)
  })

  test("a row has one quiet line under its title: its state, and its pull request or else its branch", async () => {
    const { row } = mount()
    await until(() => row("Retry uploads")?.querySelector(".gha-pull-chip"))

    const line = row("Retry uploads")!.querySelector(".gha-session-meta")!
    expect(line.querySelector(".gha-state-words")?.textContent).toBe("Working")
    expect(line.querySelector(".gha-pull-chip")).not.toBeNull()
    // The pull request stands for its branch, whose name is in its tooltip.
    expect(line.querySelector(".gha-session-branch")).toBeNull()
    expect(line.querySelector(".gha-pull-chip")!.getAttribute("title")).toContain("Branch retry-upload.")
    expect(row("Spike")!.querySelector(".gha-session-branch")?.textContent).toBe("spike")
    expect(row("Spike")!.querySelector(".gha-session-chips")).toBeNull()
    // The time is on the title's line, in every row.
    expect(row("Retry uploads")!.querySelector(".gha-session-time")?.textContent).not.toBe("")
  })

  test("a chat with nothing to report is its title and its time, and no second line", async () => {
    const { row } = mount()
    const chat = await until(() => row("What does the limiter do?"))

    expect(chat.querySelector(".gha-session-meta")).toBeNull()
    expect(chat.querySelector(".gha-session-time")).not.toBeNull()
  })

  test("a repository's page leaves its sessions to the list when the list is beside it", async () => {
    const { container, state } = mount({ frame: true, panel: panelFrame({ width: 290 }) })
    await until(() => container.querySelector(".gha-frame-sidebar .gha-session-row"))
    state().nav.go({ page: "repo", repo: "acme/app" })
    await until(() => container.querySelector(".gha-filterbar"))

    expect(container.querySelector(".gha-frame-page .gha-view .gha-session-row")).toBeNull()
  })

  test("a row opens its session", async () => {
    const { row, opened } = mount()

    ;(await until(() => row("What does the limiter do?"))).click()

    expect(opened).toEqual([{ server: "sidecar", id: "ses_chat" }])
  })

  test("a pull request's chip opens its session on that pull request", async () => {
    const { row, opened, state, route } = mount({ route: "ses_work" })
    await until(() => row("Retry uploads")?.querySelector(".gha-pull-chip"))
    state().nav.go({ page: "repo", repo: "acme/app" })
    route("ses_chat")

    row("Retry uploads")!.querySelector<HTMLElement>(".gha-pull-chip")!.click()

    expect(opened).toEqual([{ server: "sidecar", id: "ses_work" }])
    route("ses_work")
    expect(state().nav.route()).toEqual({ page: "pull", repo: "acme/app", number: 7 })
  })

  test("Archive puts a session away at once, and Undo in its toast brings it back", async () => {
    const { row, called, toasts } = mount()

    ;(await until(() => row("Spike")?.querySelector<HTMLButtonElement>('button[aria-label="Archive"]'))).click()

    await until(() => !row("Spike"))
    expect(called("archiveSession")).toEqual([{ sessionID: "ses_failed", archived: true }])
    const toast = await until(() => toasts.find((shown) => shown.title === "Archived “Spike”"))
    toast.actions!.find((action) => action.label === "Undo")!.run()
    await until(() => row("Spike"))
    expect(called("archiveSession")).toEqual([
      { sessionID: "ses_failed", archived: true },
      { sessionID: "ses_failed", archived: false },
    ])
  })

  test("the session on screen can be archived too, without a question, and Undo restores it", async () => {
    const asked: unknown[] = []
    const { row, called, toasts, ctx } = mount({ route: "ses_work" })
    ctx.dialogs.confirm = (async (question: unknown) => (asked.push(question), false)) as never

    ;(await until(() => row("Retry uploads")?.querySelector<HTMLButtonElement>('button[aria-label="Archive"]'))).click()

    await until(() => called("archiveSession").length === 1)
    expect(asked).toEqual([])
    ;(await until(() => toasts.find((shown) => shown.title === "Archived “Retry uploads”")))
      .actions!.find((action) => action.label === "Undo")!
      .run()
    await until(() => called("archiveSession").length === 2)
    expect(called("archiveSession")[1]).toEqual({ sessionID: "ses_work", archived: false })
  })

  test("the Archived view lists archived sessions, and Restore brings one back", async () => {
    const old = entry("ses_old", { title: "Old investigation", repo: "acme/app", branch: "old", updatedAt: 5 })
    const { container, row, called } = mount({ handlers: server([...SESSIONS, old], ["ses_old"]) as Record<string, Handler> })
    await until(() => row("Retry uploads"))
    expect(row("Old investigation")).toBeUndefined()

    button(container, "Archived sessions")!.click()

    const archived = await until(() => [...container.querySelectorAll<HTMLElement>(".gha-archived-row")].find((element) => element.textContent?.includes("Old investigation")))
    expect(called("sessions")).toContainEqual({ archived: true })
    button(archived, "Restore")!.click()
    await until(() => !container.querySelector(".gha-archived-row"))
    expect(called("archiveSession")).toEqual([{ sessionID: "ses_old", archived: false }])
    button(container, "Back to sessions")!.click()
    await until(() => row("Old investigation"))
  })

  test("a repository's name opens its page, and the repository on screen is highlighted", async () => {
    const { container, row, state } = mount({ route: "ses_chat" })
    await until(() => row("Retry uploads"))
    const folder = () => container.querySelector<HTMLElement>('.gha-folder[data-repo="acme/app"] .gha-folder-header')!
    expect(folder().classList.contains("gha-folder-selected")).toBe(false)

    button(folder(), "Open acme/app")!.click()

    expect(state().nav.route()).toEqual({ page: "repo", repo: "acme/app" })
    expect(folder().classList.contains("gha-folder-selected")).toBe(true)
    state().nav.go({ page: "pull", repo: "acme/app", number: 7 })
    expect(folder().classList.contains("gha-folder-selected")).toBe(true)
    state().nav.go({ page: "home" })
    expect(folder().classList.contains("gha-folder-selected")).toBe(false)
  })

  test("the repository's row opens it, so its buttons are only New session and the menu", async () => {
    const { container, row } = mount({ route: "ses_chat" })
    await until(() => row("Retry uploads"))

    const actions = container.querySelector<HTMLElement>('.gha-folder[data-repo="acme/app"] .gha-folder-actions')!
    expect([...actions.querySelectorAll("button")].map((element) => element.getAttribute("aria-label"))).toEqual(["New session", "Actions for acme/app"])
  })

  test("the chevron folds a repository's sessions away and back, keeping them ready to slide open", async () => {
    const { container, row } = mount()
    await until(() => row("Retry uploads"))
    const folder = () => container.querySelector<HTMLElement>('.gha-folder[data-repo="acme/app"]')!
    const fold = () => folder().querySelector<HTMLElement>(".gha-collapse")!

    button(folder(), "Collapse acme/app")!.click()

    expect(fold().classList.contains("gha-collapse-closed")).toBe(true)
    expect(fold().hasAttribute("inert")).toBe(true)
    button(folder(), "Expand acme/app")!.click()
    expect(fold().classList.contains("gha-collapse-closed")).toBe(false)
    expect(fold().hasAttribute("inert")).toBe(false)
  })

  /** The names of the icons in an element, in order. */
  const icons = (element: Element) => [...element.querySelectorAll("[data-icon]")].map((icon) => icon.getAttribute("data-icon"))

  test("a repository's icon is its fold button: a folder, open while its sessions show, with a chevron for hover", async () => {
    const { container, row } = mount()
    await until(() => row("Retry uploads"))
    const header = () => container.querySelector<HTMLElement>('.gha-folder[data-repo="acme/app"] .gha-folder-header')!

    expect(icons(button(header(), "Collapse acme/app")!)).toEqual(["folder-open", "chevron-right"])
    expect(icons(button(header(), "Open acme/app")!)).toEqual([])

    button(header(), "Collapse acme/app")!.click()

    expect(icons(button(header(), "Expand acme/app")!)).toEqual(["folder", "chevron-right"])
  })

  test("a private repository keeps its lock, open or folded", async () => {
    const locked = { ...repositories, repos: repositories.repos.map((entry) => (entry.repo === "acme/app" ? { ...entry, isPrivate: true } : entry)) }
    const { container, row } = mount({ handlers: { repositories: (() => locked) as Handler } })
    await until(() => row("Retry uploads"))
    const header = () => container.querySelector<HTMLElement>('.gha-folder[data-repo="acme/app"] .gha-folder-header')!

    await until(() => button(header(), "Collapse acme/app") && icons(button(header(), "Collapse acme/app")!)[0] === "lock")
    expect(icons(button(header(), "Collapse acme/app")!)).toEqual(["lock", "chevron-right"])
    button(header(), "Collapse acme/app")!.click()
    expect(icons(button(header(), "Expand acme/app")!)).toEqual(["lock", "chevron-right"])
  })

  test("Chats folds the same way: its speech bubble is the button, with a chevron for hover", async () => {
    const { container } = mount()
    const header = await until(() => container.querySelector<HTMLElement>(".gha-chats .gha-folder-header"))

    expect(icons(button(header, "Collapse Chats")!)).toEqual(["comment", "chevron-right"])
    expect(header.querySelectorAll(".gha-folder-label [data-icon]").length).toBe(0)
  })

  test("Remove from the list asks first, then takes the repository and its sessions out", async () => {
    const asked: Array<{ title: string }> = []
    const { container, row, called, ctx } = mount()
    ctx.dialogs.confirm = (async (question: { title: string }) => (asked.push(question), true)) as never
    await until(() => row("Retry uploads"))

    button(container, "Actions for acme/app")!.click()
    button(container, "Remove from the list")!.click()

    await until(() => called("listRepo").length === 1)
    expect(asked.map((question) => question.title)).toEqual(["Remove acme/app from the list?"])
    expect(called("listRepo")).toEqual([{ repo: "acme/app", listed: false }])
    await until(() => !row("Retry uploads"))
    expect(row("What does the limiter do?")).toBeDefined()
  })

  /** The checkbox of a repository in the Add repository checklist. */
  const box = (picker: HTMLElement, repo: string) =>
    [...picker.querySelectorAll<HTMLElement>(".gha-add-row")].find((element) => element.textContent?.includes(repo))?.querySelector<HTMLInputElement>('input[type="checkbox"]')
  /** The checklist's Add button, whose label counts the repositories ticked. */
  const adding = (picker: HTMLElement) => [...picker.querySelectorAll("button")].find((element) => element.textContent?.startsWith("Add "))
  const filterTo = (picker: HTMLElement, text: string) => {
    const input = picker.querySelector<HTMLInputElement>('input[aria-label="Filter repositories"]')!
    input.value = text
    input.dispatchEvent(new InputEvent("input", { bubbles: true }))
  }

  test("the session list and the Add repository list stretch past their ends", async () => {
    const { container, row, dialog } = mount()
    await until(() => row("Retry uploads"))

    expect(container.querySelector(".gha-scroll")!.classList.contains("gha-bounce")).toBe(true)

    button(container, "Add repository")!.click()
    const picker = await until(() => dialog("Add a repository"))

    expect(picker.querySelector(".gha-add-repo-list")!.classList.contains("gha-bounce")).toBe(true)
  })

  test("a session a chat started links back to the chat, and the chat links to it", async () => {
    const spawned = entry("ses_spawned", { title: "Raise the retry limit", repo: "acme/app", branch: "retry-limit", worktree: true, from: "ses_chat", updatedAt: 45 })
    const { row, opened } = mount({ handlers: { sessions: server([...SESSIONS, spawned]).sessions } })
    await until(() => row("Raise the retry limit"))

    const back = row("Raise the retry limit")!.querySelector<HTMLElement>(".gha-chip-origin")!
    expect(back.title).toBe("Started from the chat “What does the limiter do?”")
    const started = row("What does the limiter do?")!.querySelector<HTMLElement>(".gha-chip-started")!
    expect(started.textContent).toContain("app")
    expect(started.title).toBe("Started “Raise the retry limit” in acme/app")

    back.click()
    started.click()

    expect(opened.map((ref) => (ref as { id: string }).id)).toEqual(["ses_chat", "ses_spawned"])
  })

  test("a session whose chat is gone or archived shows no link back", async () => {
    const orphan = entry("ses_orphan", { title: "Orphan", repo: "acme/app", branch: "orphan", from: "ses_gone", updatedAt: 45 })
    const { row } = mount({ handlers: { sessions: server([...SESSIONS, orphan]).sessions } })
    await until(() => row("Orphan"))

    expect(row("Orphan")!.querySelector(".gha-chip-origin")).toBeNull()
  })

  test("Add repository is a checklist of the repositories not in the list, cloned ones first, added together", async () => {
    const { container, row, called, dialog } = mount()
    await until(() => row("Retry uploads"))

    button(container, "Add repository")!.click()

    const picker = await until(() => dialog("Add a repository"))
    // The host's normal dialog is 368px tall whatever it holds: a long list would show two rows at a time.
    expect(picker.dataset.size).toBe("fit")
    await until(() => picker.querySelectorAll(".gha-add-row").length === 2)
    expect([...picker.querySelectorAll(".gha-add-row .gha-row-title")].map((title) => title.textContent)).toEqual(["acme/site", "acme/docs"])
    // Without the desktop app there is no folder picker to offer.
    expect(button(picker, "Choose a folder…")).toBeUndefined()
    expect(adding(picker)!.textContent).toBe("Add repositories")
    expect(adding(picker)!.disabled).toBe(true)

    box(picker, "acme/site")!.click()
    expect(adding(picker)!.textContent).toBe("Add 1 repository")
    box(picker, "acme/docs")!.click()
    expect(adding(picker)!.textContent).toBe("Add 2 repositories")
    adding(picker)!.click()

    await until(() => called("listRepos").length === 1)
    expect(called("listRepos")).toEqual([{ repos: ["acme/site", "acme/docs"], listed: true }])
    expect(called("listRepo")).toEqual([])
    await until(() => !dialog("Add a repository"))
    await until(() => [...container.querySelectorAll(".gha-folder-name")].map((name) => name.textContent).includes("docs"))
  })

  test("ticks stay while the checklist is filtered, a tick can be taken back, and Close adds nothing", async () => {
    const { container, row, called, dialog } = mount()
    await until(() => row("Retry uploads"))
    button(container, "Add repository")!.click()
    const picker = await until(() => dialog("Add a repository"))
    await until(() => picker.querySelectorAll(".gha-add-row").length === 2)

    box(picker, "acme/site")!.click()
    filterTo(picker, "docs")
    await until(() => picker.querySelectorAll(".gha-add-row").length === 1)
    box(picker, "acme/docs")!.click()
    expect(adding(picker)!.textContent).toBe("Add 2 repositories")
    filterTo(picker, "")
    await until(() => picker.querySelectorAll(".gha-add-row").length === 2)
    expect(box(picker, "acme/site")!.checked).toBe(true)
    box(picker, "acme/docs")!.click()
    expect(adding(picker)!.textContent).toBe("Add 1 repository")

    button(picker, "Close")!.click()

    await until(() => !dialog("Add a repository"))
    expect(called("listRepos")).toEqual([])
  })

  test("a folder chosen on this computer is added at once, the ticks stay, and one outside GitHub says why", async () => {
    let answer: () => unknown = () => ({ repo: "acme/tool", directory: "/Users/m/Code/tool" })
    const { container, row, called, ctx, dialog, toasts } = mount({ handlers: { addFolder: () => answer() } })
    ctx.desktop = { pick: async () => ["/Users/m/Code/tool"] }
    await until(() => row("Retry uploads"))
    button(container, "Add repository")!.click()
    const picker = await until(() => dialog("Add a repository"))
    await until(() => picker.querySelectorAll(".gha-add-row").length === 2)
    box(picker, "acme/site")!.click()

    button(picker, "Choose a folder…")!.click()

    await until(() => called("addFolder").length === 1)
    expect(called("addFolder")).toEqual([{ directory: "/Users/m/Code/tool" }])
    await until(() => toasts.some((shown) => shown.title === "Added acme/tool to the list"))
    expect(dialog("Add a repository")).toBe(picker)
    expect(box(picker, "acme/site")!.checked).toBe(true)

    answer = () => {
      throw { message: "This folder isn't a GitHub repository. A session in it is a chat.", data: { code: "not_github" } }
    }
    button(picker, "Choose a folder…")!.click()
    await until(() => picker.textContent?.includes("This folder isn't a GitHub repository."))
  })
})

describe("the panel beside the session list", () => {
  test("two columns when the inner sidebar is open; one, with a Sessions tab, when it is closed", async () => {
    const panel = panelFrame({ opened: true })
    const { container, tabs } = mount({ frame: true, panel })

    await until(() => container.querySelector(".gha-frame-sidebar .gha-session-row"))
    expect(tabs()).toEqual(["Pull requests", "Issues"])
    expect(button(container.querySelector<HTMLElement>(".gha-hub-header")!, "New session")).toBeUndefined()

    panel.sidebar.toggle()

    await until(() => !container.querySelector(".gha-frame-sidebar"))
    expect(tabs()).toEqual(["Sessions", "Pull requests", "Issues"])
  })

  test("one column on a narrow screen and in the dialog, whatever the sidebar's setting", async () => {
    const narrow = mount({ frame: true, panel: panelFrame({ placement: "mobile", opened: true }) })
    await until(() => narrow.tabs().length === 3)
    expect(narrow.container.querySelector(".gha-frame-sidebar")).toBeNull()
    expect(button(narrow.container, "Show sessions")).toBeUndefined()
    dispose?.()
    document.body.replaceChildren()

    const dialog = mount({ frame: true })
    await until(() => dialog.tabs().length === 3)
    expect(dialog.container.querySelector(".gha-frame-sidebar")).toBeNull()
    expect(button(dialog.container, "Show sessions")).toBeUndefined()
  })

  test("Show sessions in the page's header opens the list beside it, and Hide sessions closes it", async () => {
    const { container } = mount({ frame: true, panel: panelFrame({ opened: false }) })

    ;(await until(() => button(container, "Show sessions"))).click()

    await until(() => container.querySelector(".gha-frame-sidebar"))
    expect(button(container, "Show sessions")).toBeUndefined()
    button(container, "Hide sessions")!.click()
    await until(() => !container.querySelector(".gha-frame-sidebar"))
  })

  test("the list sits at the start edge, unless OpenCode puts inner sidebars at the end", async () => {
    const before = mount({ frame: true, panel: panelFrame({ opened: true }) })
    expect((await until(() => before.container.querySelector(".gha-frame"))).classList.contains("gha-frame-start")).toBe(true)
    dispose?.()
    document.body.replaceChildren()

    const after = mount({ frame: true, panel: panelFrame({ opened: true, side: "end" }) })
    expect((await until(() => after.container.querySelector(".gha-frame"))).classList.contains("gha-frame-end")).toBe(true)
  })

  test("New chat opens a draft in the Chats folder, which belongs to no repository", async () => {
    const { container, called, drafts } = mount({
      frame: true,
      panel: panelFrame({ opened: true }),
      handlers: { chatsFolder: () => ({ directory: "/Users/m/OpenCode Chats" }) },
    })
    const chats = () => container.querySelector<HTMLElement>(".gha-chats .gha-folder-header")

    ;(await until(() => chats() && button(chats()!, "New chat"))).click()

    await until(() => drafts.length)
    expect(called("chatsFolder")).toEqual([{}])
    expect(drafts).toEqual([{ server: "sidecar", directory: "/Users/m/OpenCode Chats", prompt: "" }])
  })

  test("a Chats folder that can't be made says why, and opens nothing", async () => {
    const { container, drafts, toasts } = mount({
      frame: true,
      panel: panelFrame({ opened: true }),
      handlers: {
        chatsFolder: () => {
          throw { message: "EACCES: permission denied, mkdir '/Users/m/OpenCode Chats'" }
        },
      },
    })
    const chats = () => container.querySelector<HTMLElement>(".gha-chats .gha-folder-header")

    ;(await until(() => chats() && button(chats()!, "New chat"))).click()

    const toast = await until(() => toasts.find((shown) => shown.title === "Couldn't start a new chat"))
    expect(toast.description).toBe("EACCES: permission denied, mkdir '/Users/m/OpenCode Chats'")
    expect(drafts).toEqual([])
  })

  test("New chat sits in the Chats group, not the list's header, and the group shows with no chats yet", async () => {
    const { container } = mount({ frame: true, panel: panelFrame({ opened: true }), handlers: { sessions: () => ({ sessions: SESSIONS.filter((session) => session.repo) }) } })

    const chats = await until(() => container.querySelector<HTMLElement>(".gha-chats"))

    expect(button(chats, "New chat")).toBeDefined()
    expect(button(container.querySelector<HTMLElement>(".gha-sidebar-header")!, "New chat")).toBeUndefined()
    await until(() => chats.textContent?.includes("No chats yet"))
  })

  /** The names of the buttons in the list's header beside the page. */
  const headerButtons = (container: HTMLElement) =>
    [...container.querySelectorAll(".gha-frame-sidebar .gha-sidebar-header button")].map((element) => element.getAttribute("aria-label"))
  const filterField = (container: HTMLElement) => container.querySelector<HTMLInputElement>('.gha-frame-sidebar input[aria-label="Filter sessions"]')

  test("beside the page, the list's buttons share its header row, and filtering is one of them, with no field until asked", async () => {
    const { container, row } = mount({ frame: true, panel: panelFrame({ opened: true }) })
    await until(() => row("Retry uploads"))

    expect(headerButtons(container)).toEqual(["Hide sessions", "Filter sessions", "Add repository", "Archived sessions", "New session"])
    expect(container.querySelector(".gha-frame-sidebar .gha-sidebar-tools")).toBeNull()
    expect(filterField(container)).toBeNull()
  })

  test("Add repository is once in the list, among its buttons, not again at the end", async () => {
    const named = (container: HTMLElement, scope: string) =>
      [...container.querySelectorAll(`${scope} button`)].filter(
        (element) => element.getAttribute("aria-label") === "Add repository" || element.textContent?.trim() === "Add repository",
      )
    const beside = mount({ frame: true, panel: panelFrame({ opened: true }) })
    await until(() => beside.row("Retry uploads"))
    expect(named(beside.container, ".gha-frame-sidebar")).toHaveLength(1)
    dispose?.()
    document.body.replaceChildren()

    const tab = mount()
    await until(() => tab.row("Retry uploads"))
    expect(named(tab.container, ".gha-sidebar")).toHaveLength(1)
  })

  test("Filter sessions opens a field, ready to type in, that filters the list; Escape clears it and puts it away", async () => {
    const { container, row } = mount({ frame: true, panel: panelFrame({ opened: true }) })
    await until(() => row("Retry uploads"))

    button(container.querySelector<HTMLElement>(".gha-frame-sidebar .gha-sidebar-header")!, "Filter sessions")!.click()

    const input = await until(() => filterField(container))
    await until(() => document.activeElement === input)
    input.value = "limiter"
    input.dispatchEvent(new InputEvent("input", { bubbles: true }))
    await until(() => !row("Retry uploads"))
    expect(row("What does the limiter do?")).toBeDefined()

    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))

    await until(() => !filterField(container))
    await until(() => row("Retry uploads"))
  })

  test("Filter sessions again puts the field away and shows the whole list", async () => {
    const { container, row } = mount({ frame: true, panel: panelFrame({ opened: true }) })
    await until(() => row("Retry uploads"))
    const header = () => container.querySelector<HTMLElement>(".gha-frame-sidebar .gha-sidebar-header")!

    button(header(), "Filter sessions")!.click()
    const input = await until(() => filterField(container))
    input.value = "limiter"
    input.dispatchEvent(new InputEvent("input", { bubbles: true }))
    await until(() => !row("Retry uploads"))
    button(header(), "Filter sessions")!.click()

    await until(() => !filterField(container))
    await until(() => row("Retry uploads"))
  })

  test("Pull requests and Issues beside the page open those lists on the home page", async () => {
    const { container, state } = mount({ frame: true, panel: panelFrame({ opened: true }), route: "ses_chat" })
    state().nav.go({ page: "repo", repo: "acme/app" })

    button(await until(() => container.querySelector<HTMLElement>(".gha-sidebar-nav")), "Issues")!.click()

    expect(state().nav.route()).toEqual({ page: "home" })
    expect(state().hub.view).toBe("issues")
  })
})
