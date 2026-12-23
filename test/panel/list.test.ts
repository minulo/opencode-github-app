import { afterEach, describe, expect, test } from "vitest"
import { relist, relistAll } from "../../src/server/listing"
import type { BranchPull, RepoEntry, Repositories, SessionEntry, Settings } from "../../src/shared/types"
import { closeAll, settled, start, until, type App, type Options } from "./host"

afterEach(closeAll)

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

const branchPull = (number: number, fields: Partial<BranchPull> = {}): BranchPull => ({
  repo: "acme/app",
  number,
  title: `Pull ${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  state: "OPEN",
  isDraft: false,
  checks: "none",
  ...fields,
})

const PULLS: Record<string, BranchPull> = {
  "acme/app\nretry-upload": branchPull(7, { title: "Retry the upload when the connection drops", checks: "failure" }),
  "acme/app\nissue-3-uploads": branchPull(9, { title: "Give up later", state: "MERGED", checks: "success" }),
}

/** The plugin's server part, holding which sessions are archived and which repositories are in the list. */
function server(all: SessionEntry[] = SESSIONS, archivedAtStart: string[] = []): Record<string, Handler> {
  const archived = new Set(archivedAtStart)
  let settings = SETTINGS
  const methods = {
    status: () => ({ ok: true, user: "mona" }),
    settings: () => settings,
    inbox: () => ({ viewer: "mona", reviewRequests: [], pulls: [], issues: [], links: {}, fetchedAt: Date.now() }),
    repositories: () => repositories,
    searchRepos: () => ({ repos: [] }),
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
  return methods as Record<string, Handler>
}

/** The app on the session `on`, with every session in it and the list beside the page. */
async function open(on = "ses_chat", { answers, all = SESSIONS, ...options }: Options & { all?: SessionEntry[] } = {}) {
  const sessions = [...all].sort((a, b) => Number(b.id === on) - Number(a.id === on)).map(({ id, directory, title }) => ({ id, directory, title }))
  const app = await start({ sessions, ...options, answers: { ...server(all), ...answers } })
  const list = () => app.panel().within("sessions")
  const row = (id: string) => list().within(`list:${id}`)
  /** What a row's mark says, as a screen reader does. */
  const doing = (id: string) => row(id).nodes.find((node) => node.props.role === "img")?.props.label
  /** What a row says of its branch's pull request, and what it says on hover. */
  const chip = (id: string) => {
    const found = row(id).within(`list:${id}:pull`)
    return found.nodes.length ? { text: found.text.replace(/\n/g, " "), help: found.nodes[0].props.help } : undefined
  }
  const shown = (id: string) => row(id).nodes.length > 0
  await until(() => shown(all[0].id), "the session list", () => app.panel().text)
  return { ...app, list, row, doing, chip, shown }
}

/** The names of the icons in a part of the screen, in order. */
const icons = (screen: ReturnType<App["panel"]>) => screen.nodes.filter((node) => node.type === "icon").map((node) => node.props.icon)

describe("the session list", () => {
  test("each row shows what its agent is doing, and its branch's pull request with its checks", async () => {
    const app = await open()
    await until(() => app.chip("ses_work"))

    expect(app.doing("ses_work")).toBe("Working")
    expect(app.doing("ses_done")).toBe("Finished while you were away")
    expect(app.doing("ses_failed")).toBe("Failed")
    expect(app.doing("ses_chat")).toBe("Idle")
    expect(app.chip("ses_work")!.help).toBe("Pull request #7 is open. Checks failing. Branch retry-upload.")
    expect(app.chip("ses_done")!.help).toBe("Pull request #9 is merged. Checks passed. Branch issue-3-uploads.")
    expect(app.chip("ses_failed")).toBeUndefined()
  })

  test("a session on its repository's default branch, on no branch, or in no repository gets no pull request", async () => {
    const all = [
      entry("ses_main", { title: "On main", repo: "acme/app", branch: "main", updatedAt: 9 }),
      entry("ses_trunk", { title: "On trunk", repo: "acme/site", branch: "trunk", updatedAt: 8 }),
      entry("ses_none", { title: "No branch", repo: "acme/app", updatedAt: 7 }),
      entry("ses_chat", { title: "A chat", updatedAt: 6 }),
      entry("ses_feature", { title: "Feature", repo: "acme/app", branch: "feature", updatedAt: 5 }),
    ]
    // GitHub has a pull request for every branch it is asked about, including someone's from their fork's trunk.
    const sessionPulls = (input: { heads: Array<{ repo: string; branch: string }> }) => ({
      pulls: Object.fromEntries(input.heads.map((head, index) => [`${head.repo}\n${head.branch}`, branchPull(100 + index, { repo: head.repo, title: head.branch })])),
    })
    const catalog = { ...repositories, repos: [repo("acme/app", { defaultBranch: "main" }), repo("acme/site", { defaultBranch: "trunk" })] }
    // The catalog answers after the sessions, as it can in the app.
    const later = () => new Promise((resolve) => setTimeout(() => resolve(catalog), 50))
    const app = await open("ses_chat", { all, answers: { sessionPulls: sessionPulls as Handler, repositories: later } })

    await until(() => app.chip("ses_feature"))
    await new Promise((resolve) => setTimeout(resolve, 100))

    for (const id of ["ses_main", "ses_trunk", "ses_none", "ses_chat"]) expect(app.chip(id), id).toBeUndefined()
    const asked = app.called("sessionPulls").flatMap((input) => (input.heads as Array<{ branch: string }>).map((head) => head.branch))
    expect(asked).not.toContain("main")
    expect(asked).toContain("feature")
  })

  test("what the app knows right now comes first: an approval or a question shows at once", async () => {
    const app = await open("ses_done")

    app.change("ses_failed", { status: "waiting-permission" })
    app.change("ses_chat", { status: "waiting-question" })

    expect(app.doing("ses_failed")).toBe("Needs your approval")
    expect(app.doing("ses_chat")).toBe("Asked you a question")
    // The session on screen has been seen, whatever the server last recorded.
    expect(app.doing("ses_done")).toBe("Idle")
    expect(app.row("ses_done").nodes.some((node) => node.props.selected)).toBe(true)

    app.change("ses_chat", { status: "idle" })
    expect(app.doing("ses_chat")).toBe("Idle")
  })

  test("a session that left a shell running in the background says so, though OpenCode calls it idle", async () => {
    // Known from before the panel was there, and gone on since.
    const app = await open("ses_work", { jobs: [{ id: "job_1", kind: "shell", sessionID: "ses_chat", status: "running" }] })
    await until(() => app.doing("ses_chat") === "Running 1 shell in the background")
    expect(app.row("ses_chat").has("1 shell running")).toBe(true)

    app.jobUpdate({ id: "job_2", kind: "subagent", sessionID: "ses_chat", status: "running" })
    expect(app.doing("ses_chat")).toBe("Running 1 shell and 1 subagent in the background")

    app.jobUpdate({ id: "job_1", kind: "shell", sessionID: "ses_chat", status: "completed" })
    app.jobUpdate({ id: "job_2", kind: "subagent", sessionID: "ses_chat", status: "completed" })
    expect(app.doing("ses_chat")).toBe("Idle")
  })

  test("a row says its state in words, unless the session is idle or done and seen", async () => {
    const all = [
      ...SESSIONS,
      entry("ses_stop", { title: "Halted", repo: "acme/app", branch: "halted", outcome: "interrupted", idleAt: 15, viewedAt: 16, updatedAt: 15 }),
      entry("ses_seen", { title: "Shipped", repo: "acme/app", branch: "shipped", outcome: "succeeded", idleAt: 12, viewedAt: 13, updatedAt: 12 }),
    ]
    const app = await open("ses_chat", { all })

    for (const [id, words] of [["ses_work", "Working"], ["ses_done", "Done"], ["ses_failed", "Failed"], ["ses_stop", "Stopped"]]) expect(app.row(id).text.split("\n"), id).toContain(words)
    expect(app.doing("ses_stop")).toBe("Stopped before it finished")
    expect(app.doing("ses_seen")).toBe("Finished")
    expect(app.row("ses_seen").has("Finished")).toBe(false)
  })

  test("a pull request says in words where it stands: merged, closed, draft, or how its checks are doing", async () => {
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
    const all = cases.map(([branch], index) => entry(`ses_${branch}`, { title: branch, repo: "acme/app", branch, updatedAt: 100 - index }))
    const pulls = Object.fromEntries(cases.map(([branch, fields], index) => [`acme/app\n${branch}`, branchPull(index + 1, fields)]))
    const app = await open("ses_open", { all, answers: { sessionPulls: () => ({ pulls }) } })
    await until(() => app.chip("ses_open"))

    for (const [branch, , text] of cases) expect(app.chip(`ses_${branch}`)!.text).toBe(text)
  })

  test("only a session that finished while you were away has a title that stands out", async () => {
    const app = await open()
    const color = (id: string, title: string) => app.row(id).nodes.find((node) => node.words === title)!.props.color

    expect(color("ses_done", "Fix #3")).toBe("text-strong")
    expect(color("ses_work", "Retry uploads")).toBe("text-base")
    expect(color("ses_chat", "What does the limiter do?")).toBe("text-base")
  })

  test("a pull request stands for its branch; a session without one shows its branch, and a quiet chat only its title and time", async () => {
    const app = await open()
    await until(() => app.chip("ses_work"))

    expect(app.row("ses_work").has("retry-upload")).toBe(false)
    expect(app.row("ses_failed").has("spike")).toBe(true)
    expect(app.row("ses_chat").text.split("\n")).toHaveLength(2)
  })

  test("a session on its repository's default branch doesn't name it", async () => {
    const all = [...SESSIONS, entry("ses_main", { title: "On main", repo: "acme/app", branch: "main", updatedAt: 9 })]
    const catalog = { ...repositories, repos: [repo("acme/app", { defaultBranch: "main" })] }
    const app = await open("ses_chat", { all, answers: { repositories: () => catalog } })

    await until(() => !app.row("ses_main").text.split("\n").includes("main"))
    expect(app.row("ses_failed").has("spike")).toBe(true)
  })

  test("a row opens its session, with the panel beside it", async () => {
    const app = await open("ses_work")

    await app.press("What does the limiter do?. Idle")

    expect(app.current()).toBe("ses_chat")
    expect(app.panels.ses_chat.visible).toBe("github-app:work")
  })

  test("a pull request in the list opens its session on that pull request", async () => {
    const app = await open("ses_chat")
    await until(() => app.chip("ses_work"))

    await app.press("Pull request #7 is open.")

    expect(app.current()).toBe("ses_work")
    expect(app.trail()).toBe("acme/app / Pull requests / #7")
  })

  test("Archive puts a session away at once, without a question, and Undo in its toast brings it back", async () => {
    // One that is not on screen, and the one that is.
    for (const id of ["ses_failed", "ses_chat"]) {
      const app = await open("ses_chat")

      await app.press("Archive", () => app.row(id))

      await until(() => !app.shown(id))
      expect(app.question()).toBeUndefined()
      const toast = await until(() => app.toasts.find((shown) => shown.title.startsWith("Archived “")))
      toast.actions!.find((action) => action.label === "Undo")!.run()
      await until(() => app.shown(id))
      expect(app.called("archiveSession")).toEqual([
        { sessionID: id, archived: true },
        { sessionID: id, archived: false },
      ])
    }
  })

  test("the Archived view lists archived sessions, and Restore brings one back", async () => {
    const all = [...SESSIONS, entry("ses_old", { title: "Old investigation", repo: "acme/app", branch: "old", updatedAt: 5 })]
    const app = await open("ses_chat", { all, answers: server(all, ["ses_old"]) })
    expect(app.list().has("Old investigation")).toBe(false)

    await app.press("Archived sessions")
    await app.shows("Old investigation", app.list)
    expect(app.called("sessions")).toContainEqual({ archived: true })
    await app.press("Restore")

    await app.shows("No archived sessions.", app.list)
    expect(app.called("archiveSession")).toEqual([{ sessionID: "ses_old", archived: false }])
    await app.press("Back to sessions")
    await until(() => app.shown("ses_old"))
  })

  test("a repository's name opens its page, and it is highlighted while its page shows", async () => {
    const app = await open()
    const highlighted = () => app.list().within("folder:acme/app:header").nodes[0].props.fill === "surface-selected"
    expect(highlighted()).toBe(false)

    await app.press("Open acme/app")

    expect(app.trail()).toBe("acme/app")
    expect(highlighted()).toBe(true)
    app.link("https://github.com/acme/app/pull/7")
    expect(highlighted()).toBe(false)
  })

  test("a repository's folder folds its sessions away and back, and stays folded after a restart", async () => {
    const app = await open()
    const mark = () => icons(app.list().within("folder:acme/app:header"))[0]
    expect(mark()).toBe("github-app:folder-open")

    await app.press("Collapse acme/app")

    expect(app.shown("ses_work")).toBe(false)
    expect(app.shown("ses_chat")).toBe(true)
    expect(mark()).toBe("folder")
    const again = await start({ kept: app.memory, answers: server() })
    await again.press("Expand acme/app")
    expect(again.panel().has("Retry uploads")).toBe(true)
  })

  test("a folded repository shows what its most urgent session is doing", async () => {
    const app = await open()
    const marks = () => app.list().within("folder:acme/app:header").nodes.filter((node) => node.props.role === "img").map((node) => node.props.label)
    expect(marks()).toEqual([])

    await app.press("Collapse acme/app")
    expect(marks()).toEqual(["Working"])

    app.change("ses_failed", { status: "waiting-permission" })
    expect(marks()).toEqual(["Needs your approval"])
  })

  test("a repository without sessions is its header alone, with nothing to fold", async () => {
    const listed = { ...SETTINGS, pinned: ["acme/docs"] }
    const app = await open("ses_chat", { answers: { settings: () => listed } })
    await until(() => app.list().buttons.includes("Open acme/docs"))

    expect(app.list().within("folder:acme/docs:section").text.split("\n")).toEqual(["docs", "acme"])
    expect(app.list().buttons).not.toContain("Collapse acme/docs")
    expect(icons(app.list().within("folder:acme/docs:header"))[0]).toBe("folder")
  })

  test("a repository's name has the row to itself: its hidden buttons lie over the end, and its owner takes what is left", async () => {
    const app = await open()
    const header = app.list().within("folder:acme/app:header")
    const at = (words: string) => header.nodes.find((node) => node.type === "text" && node.words === words)!.props

    expect(at("acme")).toMatchObject({ w: 0, grow: 1 })
    const hidden = header.nodes.filter((node) => node.props.revealOnHover)
    expect(hidden).toHaveLength(1)
    expect(hidden[0].props.pin).toEqual({ right: 0, top: 0 })
  })

  test("pointing at a title or a repository too long for the list shows all of it; a short one has no tooltip", async () => {
    const long = "Retry the upload when the connection drops halfway"
    const app = await open("ses_chat", { all: [...SESSIONS, entry("ses_long", { title: long, repo: "acme/app", branch: "retry", updatedAt: 9 })] })
    const help = (id: string, title: string) => app.row(id).nodes.find((node) => node.words === title)!.props.help

    expect(help("ses_long", long)).toBe(long)
    expect(help("ses_work", "Retry uploads")).toBeUndefined()
  })

  test("a private repository keeps its lock, open or folded", async () => {
    const locked = { ...repositories, repos: repositories.repos.map((entry) => ({ ...entry, isPrivate: true })) }
    const app = await open("ses_chat", { answers: { repositories: () => locked } })
    const mark = () => icons(app.list().within("folder:acme/app:header"))[0]
    await until(() => mark() === "lock")

    await app.press("Collapse acme/app")

    expect(mark()).toBe("lock")
  })

  test("Remove from the list asks first, then takes the repository and its sessions out", async () => {
    const app = await open()

    await app.pick("Actions for acme/app", "Remove from the list")

    expect((await until(app.question)).title).toBe("Remove acme/app from the list?")
    expect(app.called("listRepo")).toEqual([])
    app.answer(true)
    await until(() => !app.shown("ses_work"))
    expect(app.called("listRepo")).toEqual([{ repo: "acme/app", listed: false }])
    expect(app.shown("ses_chat")).toBe(true)
  })

  test("a session a chat started links back to the chat, and the chat links to it", async () => {
    const all = [...SESSIONS, entry("ses_spawned", { title: "Raise the retry limit", repo: "acme/app", branch: "retry-limit", worktree: true, from: "ses_chat", updatedAt: 45 })]
    const app = await open("ses_work", { all })

    await app.press("Started from the chat “What does the limiter do?”", () => app.row("ses_spawned"))
    expect(app.current()).toBe("ses_chat")

    await app.press("Started “Raise the retry limit” in acme/app", () => app.row("ses_chat"))
    expect(app.current()).toBe("ses_spawned")
  })

  test("a session whose chat is gone or archived shows no link back", async () => {
    const all = [...SESSIONS, entry("ses_orphan", { title: "Orphan", repo: "acme/app", branch: "orphan", from: "ses_gone", updatedAt: 45 })]
    const app = await open("ses_chat", { all })

    expect(app.row("ses_orphan").buttons.some((name) => name.startsWith("Started from"))).toBe(false)
  })
})

describe("Add repository", () => {
  /** The checklist, opened, with the repositories that can be added in it. */
  async function picker(options?: Options) {
    const app = await open("ses_chat", options)
    await app.press("Add repository")
    await app.shows("acme/docs", app.dialog)
    const offered = () => app.dialog()!.nodes.filter((node) => node.props.role === "checkbox")
    const ticked = () => offered().filter((node) => node.props.selected).map((node) => node.props.label)
    const add = () => app.dialog()!.nodes.find((node) => node.props.key?.endsWith(":add"))!.props
    return { ...app, offered, ticked, add }
  }

  test("is a checklist of the repositories not in the list, cloned ones first, added together", async () => {
    const app = await picker()

    expect(app.offered().map((node) => node.props.label)).toEqual(["acme/site", "acme/docs"])
    expect(app.add()).toMatchObject({ label: "Add repositories", disabled: true })

    await app.press("acme/site", app.dialog)
    expect(app.add().label).toBe("Add 1 repository")
    await app.press("acme/docs", app.dialog)
    await app.press("Add 2 repositories", app.dialog)

    await until(() => !app.dialogId())
    expect(app.called("listRepos")).toEqual([{ repos: ["acme/site", "acme/docs"], listed: true }])
    await until(() => app.list().buttons.includes("Open acme/docs"))
  })

  test("ticks stay while the checklist is filtered, a tick can be taken back, and Close adds nothing", async () => {
    const app = await picker()
    const filter = (text: string) => app.type("Filter repositories", text, { where: app.dialog })

    await app.press("acme/site", app.dialog)
    await filter("docs")
    expect(app.offered()).toHaveLength(1)
    await app.press("acme/docs", app.dialog)
    expect(app.add().label).toBe("Add 2 repositories")
    await filter("")
    expect(app.ticked()).toEqual(["acme/site", "acme/docs"])
    await app.press("acme/docs", app.dialog)
    expect(app.ticked()).toEqual(["acme/site"])

    await app.press("Close", app.dialog)

    expect(app.dialogId()).toBeUndefined()
    expect(app.called("listRepos")).toEqual([])
  })

  test("a folder chosen on this computer is added at once, the ticks stay, and one outside GitHub says why", async () => {
    let answer: () => unknown = () => ({ repo: "acme/tool", directory: "/Users/m/Code/tool" })
    const app = await picker({ answers: { addFolder: () => answer() } })
    app.pickFolder("/Users/m/Code/tool")
    await app.press("acme/site", app.dialog)

    await app.press("Choose a folder…", app.dialog)

    await until(() => app.toasts.some((shown) => shown.title === "Added acme/tool to the list"))
    expect(app.called("addFolder")).toEqual([{ directory: "/Users/m/Code/tool" }])
    expect(app.ticked()).toEqual(["acme/site"])

    answer = () => {
      throw { message: "This folder isn't a GitHub repository. A session in it is a chat.", data: { code: "not_github" } }
    }
    await until(() => !app.dialog()!.find("Choose a folder…")!.props.disabled)
    await app.press("Choose a folder…", app.dialog)
    await app.shows("This folder isn't a GitHub repository.", app.dialog)
  })
})

describe("the session list beside the page", () => {
  test("shows with the panel's sidebar open; closed, the home page has a Sessions tab instead", async () => {
    const app = await start({ answers: server() })
    const tabs = () => app.panel().within("hub").nodes.filter((node) => node.props.role === "tab" && node.props.key?.startsWith("hub:tabs")).map((node) => node.props.label!.replace(", selected", ""))
    expect(app.panel().within("sessions").nodes.length).toBeGreaterThan(0)
    expect(tabs()).toEqual(["Pull requests", "Issues"])

    await app.press("Hide sessions")

    expect(tabs()).toEqual(["Sessions", "Pull requests", "Issues"])
    await app.press("Show sessions")
    expect(tabs()).toEqual(["Pull requests", "Issues"])
  })

  test("is one column with the page on a narrow screen and in the window for Home, whatever the sidebar's setting", async () => {
    const narrow = await start({ narrow: true })
    expect(narrow.panel().find("Sessions, selected")).toBeDefined()
    expect(narrow.panel().find("Show sessions")).toBeUndefined()

    const home = await start({ home: true })
    await home.run("work")
    expect(home.dialog()!.find("Sessions, selected")).toBeDefined()
    expect(home.dialog()!.find("Show sessions")).toBeUndefined()
  })

  test("sits at the start edge, unless OpenCode puts inner sidebars at the end", async () => {
    const order = (app: App) => app.panel().nodes.find((node) => node.type === "splitPane")!.children.map((node) => node.props.key)

    expect(order(await start({ side: "start" }))).toEqual(["list", "page"])
    expect(order(await start({ side: "end" }))).toEqual(["page", "list"])
  })

  test("covers the page when there is no room for both", async () => {
    const app = await start()

    expect(app.panel("work", 400).nodes[0].props.key).toBe("sessions")
  })

  test("New chat, in the Chats group, opens a draft in the Chats folder, which belongs to no repository", async () => {
    const app = await open("ses_work", { answers: { chatsFolder: () => ({ directory: "/Users/m/OpenCode Chats" }) } })

    await app.press("New chat, in no repository")

    await until(() => app.drafts.length)
    expect(app.drafts).toEqual(["/Users/m/OpenCode Chats"])
  })

  test("a Chats folder that can't be made says why, and opens nothing", async () => {
    const app = await open("ses_work", {
      answers: {
        chatsFolder: () => {
          throw { message: "EACCES: permission denied, mkdir '/Users/m/OpenCode Chats'" }
        },
      },
    })

    await app.press("New chat, in no repository")

    const toast = await until(() => app.toasts.find((shown) => shown.title === "Couldn't start a new chat"))
    expect(toast.description).toBe("EACCES: permission denied, mkdir '/Users/m/OpenCode Chats'")
    expect(app.drafts).toEqual([])
  })

  test("Chats shows with no chats yet", async () => {
    const app = await open("ses_work", { all: SESSIONS.filter((session) => session.repo) })

    expect(app.list().has("Chats")).toBe(true)
    expect(app.list().buttons).toContain("New chat, in no repository")
  })

  test("Filter sessions opens a field, ready to type in, that filters the list; Escape clears it and puts it away", async () => {
    const app = await open()
    const field = () => app.list().nodes.find((node) => node.props.label === "Filter sessions" && "editor" in node.props)
    expect(field()).toBeUndefined()

    await app.press("Filter sessions")
    await until(() => (field()!.props.editor as { focused: boolean }).focused)
    await app.type("Filter sessions", "limiter")

    expect(app.shown("ses_work")).toBe(false)
    expect(app.shown("ses_chat")).toBe(true)

    app.key("Filter sessions", "Escape")

    expect(field()).toBeUndefined()
    expect(app.shown("ses_work")).toBe(true)
  })

  test("its button puts the field away too, and shows the whole list", async () => {
    const app = await open()
    await app.press("Filter sessions")
    await app.type("Filter sessions", "limiter")

    await app.press("Stop filtering")

    expect(app.shown("ses_work")).toBe(true)
    await app.press("Filter sessions")
    await settled()
    expect(app.shown("ses_work")).toBe(true)
  })

  test("its Pull requests and Issues open those lists on the home page", async () => {
    const app = await open("ses_chat")
    app.link("https://github.com/acme/app/pull/7")

    await app.press("Issues", app.list)

    expect(app.trail()).toBe("home")
    expect(app.tab()).toBe("Issues")
  })

  test("a repository's page leaves its sessions to the list beside it, and shows them itself without one", async () => {
    const beside = await open("ses_work")
    const itself = await start({ closed: true, answers: server(), sessions: [{ id: "ses_failed", directory: "/work/ses_failed", title: "Spike" }] })
    const own = (app: App) => app.panel().within("page").has("Retry uploads")
    beside.emit("open", { sessionID: "ses_work", route: { page: "repo", repo: "acme/app" } })
    itself.emit("open", { sessionID: "ses_failed", route: { page: "repo", repo: "acme/app" } })

    await until(() => own(itself))
    expect(own(beside)).toBe(false)
  })
})
