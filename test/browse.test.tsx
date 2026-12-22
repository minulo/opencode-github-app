import { render } from "solid-js/web"
import { afterEach, describe, expect, test, vi } from "vitest"
import { Shell } from "../src/gui/shell"
import { createState } from "../src/gui/state"
import type { Route } from "../src/gui/nav"
import type { PullDetail } from "../src/shared/types"
import { handlers, issue, pull } from "./fixtures"
import { button, host, until } from "./host"

const holder = vi.hoisted(() => ({ ctx: undefined as unknown }))

vi.mock("@opencode/plugin/gui", async (original) => ({ ...(await original<object>()), usePlugin: () => holder.ctx }))

type Handlers = Record<string, (input: never) => unknown>

let dispose: (() => void) | undefined

afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
})

/** The panel under a stand-in host, on the page `at` when given. `more` answers server calls in place of the fixtures. */
function mount(at?: Route, more: Handlers = {}) {
  const fake = host({ ...(handlers as Handlers), prompt: () => ({ prompt: "Fix it." }), send: () => ({}), ...more })
  holder.ctx = fake.ctx
  fake.route("ses_1")
  const container = document.createElement("div")
  document.body.append(container)
  let state!: ReturnType<typeof createState>
  dispose = render(() => {
    state = createState(fake.ctx as never)
    if (at) state.nav.go(at)
    return <Shell />
  }, container)
  const text = () => container.textContent ?? ""
  const called = (method: string) => fake.calls.filter((call) => call.method === method).map((call) => call.input as Record<string, unknown>)
  const press = async (name: string, within: () => HTMLElement = () => container) => (await until(() => button(within(), name))).click()
  return { ...fake, container, state, text, called, press }
}

const PULL: Route = { page: "pull", repo: "acme/app", number: 7 }
const ISSUE: Route = { page: "issue", repo: "acme/app", number: 3 }
const REPO: Route = { page: "repo", repo: "acme/app" }

const failed = (code: string, message: string) => () => {
  throw { message, data: { code } }
}

describe("going from page to page inside the panel", () => {
  test("a pull request opens in the panel, under a trail that leads back", async () => {
    const { state, text, container } = mount()

    state.openPull({ repo: "acme/app", number: 7 })
    await until(() => text().includes("Retry the upload when the connection drops"))

    const trail = [...container.querySelectorAll(".gha-crumb")].map((crumb) => crumb.textContent?.replace("/", "").trim() || crumb.querySelector("button")?.title)
    expect(trail).toEqual(["GitHub", "acme/app", "Pull requests", "#7"])
  })

  test("what the list already said about it is on the page at once, while the rest loads", async () => {
    const never = () => new Promise<never>(() => {})
    const { state, container } = mount(undefined, { pull: never, issue: never })

    state.openPull({ repo: "acme/app", number: 7, title: "Retry the upload when the connection drops" })
    const heading = await until(() => container.querySelector(".gha-view .gha-pull-header h3"))
    expect(heading.textContent).toBe("Retry the upload when the connection drops #7")

    state.openIssue({ repo: "acme/app", number: 3, title: "Uploads give up too early" })
    await until(() => container.querySelector(".gha-view .gha-pull-header h3")?.textContent === "Uploads give up too early #3")
  })

  test("it opens in the GitHub tab, not as a tab of its own", async () => {
    const { state, shown } = mount()

    state.openPull({ repo: "acme/app", number: 7 })

    expect(shown.map((entry) => entry.key)).toEqual(["github-app:work"])
  })

  test("Back returns to home and Forward to the pull request", async () => {
    const { state, container, press } = mount()
    state.openPull({ repo: "acme/app", number: 7 })
    await until(() => container.querySelector(".gha-navbar"))

    await press("Back")
    await until(() => !container.querySelector(".gha-navbar"))
    expect(state.nav.route()).toEqual({ page: "home" })

    await press("Forward")
    await until(() => container.querySelector(".gha-navbar"))
    expect(state.nav.route()).toEqual(PULL)
  })

  test("home is still there behind another page, as it was left", async () => {
    const { state, container } = mount()
    state.setHub("view", "pulls")
    const search = await until(() => container.querySelector<HTMLInputElement>(".gha-hub-search input"))

    state.openPull({ repo: "acme/app", number: 7 })
    await until(() => container.querySelector(".gha-navbar"))

    expect(container.querySelector(".gha-hub-search input")).toBe(search)
    expect(container.querySelector(".gha-page-hidden .gha-hub")).not.toBeNull()
  })

  test("each page's list stretches past its ends and springs back", async () => {
    for (const at of [undefined, PULL, ISSUE, REPO]) {
      const { container } = mount(at)
      const lists = () => [...container.querySelectorAll(".gha-page:not(.gha-page-hidden) .gha-scroll")]

      await until(() => lists().length > 0)

      expect(lists().every((list) => list.classList.contains("gha-bounce"))).toBe(true)
      dispose?.()
      dispose = undefined
      document.body.replaceChildren()
    }
  })

  test("a row of a home list opens in place", async () => {
    const { state, container, text } = mount()
    state.setHub("view", "pulls")

    ;(await until(() => [...container.querySelectorAll<HTMLElement>(".gha-row")].find((row) => row.textContent?.includes("Share the retry helper")))).click()

    await until(() => state.nav.route().page === "pull")
    expect(state.nav.route()).toEqual({ page: "pull", repo: "acme/app", number: 12 })
    await until(() => text().includes("wants to merge"))
  })

  test("the trail's repository opens that repository's pull requests", async () => {
    const { container, state, called } = mount(PULL)

    ;(await until(() => [...container.querySelectorAll<HTMLButtonElement>(".gha-crumb-link")].find((link) => link.textContent === "acme/app"))).click()

    expect(state.nav.route()).toEqual(REPO)
    await until(() => called("search").some((input) => input.repo === "acme/app" && input.query === "is:pr is:open"))
  })

  test("a session opened from the panel has the panel beside it", async () => {
    const { state, opened, shown } = mount()

    state.openSession("ses_9")

    expect(opened).toEqual([{ server: "sidecar", id: "ses_9" }])
    await until(() => shown.some((entry) => entry.key === "github-app:work" && entry.session === "ses_9"))
  })
})

describe("a pull request's conversation", () => {
  test("it reads top to bottom as on GitHub: description, commits, comments, reviews with their threads, events", async () => {
    const { text } = mount(PULL)
    await until(() => text().includes("mentioned this in"))

    const order = [
      "Uploads failed for good on the first dropped connection.",
      "Retry uploads three times",
      "requested a review from @hubot",
      "Tried it on a flaky connection",
      "@hubot requested changes",
      "Two things before this can go in.",
      "src/upload/retry.ts:42",
      "for (let i = 0; i < attempts; i++) {",
      "What happens when `attempts` is 0?",
      "@octocat approved these changes",
      "Throw when no attempts are allowed",
      "Share the retry helper with downloads",
      "added the uploads label",
    ].map((part) => text().indexOf(part))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(order.every((index) => index >= 0)).toBe(true)
  })

  test("a settled thread is folded, and opens when its row is pressed", async () => {
    const { container, text } = mount(PULL)
    const row = await until(() => [...container.querySelectorAll<HTMLButtonElement>("button.gha-thread-path")].find((entry) => entry.textContent?.includes("client.ts")))
    expect(row.getAttribute("aria-expanded")).toBe("false")
    expect(text()).not.toContain("Nit: name the constant.")

    row.click()

    await until(() => text().includes("Nit: name the constant."))
  })

  test("when the full timeline can't be read, the comments and reviews that came with the pull request still show", async () => {
    const timeline: PullDetail["timeline"] = [{ id: "IC_1", type: "comment", author: "octocat", body: "Tried it on a flaky connection.", createdAt: "2026-11-28T10:00:00Z" }]
    const { text } = mount(PULL, { pull: () => ({ ...pull, timeline }), conversation: failed("github_api", "Not Found") })

    await until(() => text().includes("Tried it on a flaky connection."))
    expect(text()).toContain("src/upload/retry.ts:42")
  })

  test("and the page says the history is incomplete, with a way to read it again", async () => {
    let fail = true
    const conversationOr = (input: never) => (fail ? failed("github_api", "TLS handshake timeout")() : handlers.conversation(input))
    const { text, press, called } = mount(PULL, { conversation: conversationOr })
    await until(() => text().includes("Some of this pull request's history couldn't be loaded"))
    expect(text()).toContain("TLS handshake timeout")

    fail = false
    await press("Try again")

    await until(() => called("conversation").length === 2)
    await until(() => !text().includes("couldn't be loaded"))
  })

  test("Reply answers the thread's first comment", async () => {
    const { container, press, called } = mount(PULL, { reply: () => ({ url: "https://example.test/r" }) })
    await press("Reply")
    const box = await until(() => container.querySelector<HTMLTextAreaElement>(".gha-thread textarea"))
    box.value = "Done in the last commit."
    box.dispatchEvent(new InputEvent("input", { bubbles: true }))

    await press("Reply", () => container.querySelector<HTMLElement>(".gha-thread .gha-editor")!)

    await until(() => called("reply").length)
    expect(called("reply")).toEqual([{ repo: "acme/app", number: 7, commentId: 71, body: "Done in the last commit." }])
  })

  test("Comments and reviews leaves out the commits and the events, and Everything brings them back", async () => {
    const { text, press } = mount(PULL)
    await until(() => text().includes("Retry uploads three times"))

    await press("Comments and reviews")

    await until(() => !text().includes("Retry uploads three times"))
    expect(text()).not.toContain("requested a review from")
    expect(text()).toContain("Tried it on a flaky connection")

    await press("Everything")
    await until(() => text().includes("Retry uploads three times"))
  })

  test("a reply that couldn't be sent stays in its box", async () => {
    const { container, press, calls } = mount(PULL, { reply: failed("github_api", "TLS handshake timeout") })
    await press("Reply")
    const box = await until(() => container.querySelector<HTMLTextAreaElement>(".gha-thread textarea"))
    box.value = "Typed on a train."
    box.dispatchEvent(new InputEvent("input", { bubbles: true }))

    await press("Reply", () => container.querySelector<HTMLElement>(".gha-thread .gha-editor")!)
    await until(() => calls.some((call) => call.method === "reply"))
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(container.querySelector<HTMLTextAreaElement>(".gha-thread textarea")?.value).toBe("Typed on a train.")
  })

  test("a comment that couldn't be sent stays in its box", async () => {
    const { container, press, calls } = mount(PULL, { comment: failed("github_api", "TLS handshake timeout") })
    const box = await until(() => container.querySelector<HTMLTextAreaElement>(".gha-conversation > .gha-editor textarea"))
    box.value = "Typed on a train."
    box.dispatchEvent(new InputEvent("input", { bubbles: true }))

    await press("Comment")
    await until(() => calls.some((call) => call.method === "comment"))
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(container.querySelector<HTMLTextAreaElement>(".gha-conversation > .gha-editor textarea")?.value).toBe("Typed on a train.")
  })

  test("Resolve conversation settles the thread", async () => {
    const { press, called } = mount(PULL, { resolveThread: () => ({}) })

    await press("Resolve conversation")

    await until(() => called("resolveThread").length)
    expect(called("resolveThread")).toEqual([{ threadId: "T1", resolve: true }])
  })

  test("Fix with the agent sends a prompt about that one thread to the pull request's session", async () => {
    const { press, called } = mount(PULL)

    await press("Fix with the agent")

    await until(() => called("send").length)
    expect(called("prompt")).toEqual([{ repo: "acme/app", number: 7, intent: "fix-thread", directory: "/work/retry-upload", threadId: "T1" }])
    expect(called("send")).toEqual([{ sessionID: "ses_1", text: "Fix it." }])
  })

  test("the merge box says what stands in the way", async () => {
    const { container } = mount(PULL)

    const box = await until(() => container.querySelector(".gha-mergebox"))

    expect([...box.querySelectorAll(".gha-row-title")].map((title) => title.textContent)).toEqual([
      "Changes requested",
      "1 failing check",
      "Out of date with the base branch",
    ])
    expect(box.textContent).toContain("Failing: unit tests")
  })

  test("Update branch brings the base branch in", async () => {
    const { press, called } = mount(PULL, { pullAction: () => ({ message: "Updating the branch with the base branch" }) })

    await press("Update branch")

    await until(() => called("pullAction").length)
    expect(called("pullAction")).toEqual([{ repo: "acme/app", number: 7, action: "update-branch" }])
  })

  test("the failing checks line opens the Checks tab", async () => {
    const { container, state } = mount(PULL)

    ;(await until(() => [...container.querySelectorAll<HTMLButtonElement>(".gha-mergebox .gha-link")].find((link) => link.textContent === "1 failing check"))).click()

    expect(state.nav.route()).toEqual({ ...PULL, tab: "checks" })
  })

  test("a draft offers Ready for review where Merge would be", async () => {
    const { container } = mount(PULL, { pull: () => ({ ...pull, isDraft: true, mergeStateStatus: "DRAFT" }) })

    const box = await until(() => container.querySelector<HTMLElement>(".gha-mergebox"))

    expect(button(box, "Ready for review")).toBeDefined()
    expect(button(box, "Merge…")).toBeUndefined()
  })

  test("Merge is the filled button only once nothing stands in its way", async () => {
    const variant = async (mergeStateStatus: string) => {
      const { container } = mount(PULL, { pull: () => ({ ...pull, mergeStateStatus }) })
      const box = await until(() => container.querySelector<HTMLElement>(".gha-mergebox"))
      const merge = button(box, "Merge…")!.dataset.variant
      dispose?.()
      return merge
    }

    expect(await variant("CLEAN")).toBe("contrast")
    expect(await variant("BLOCKED")).toBe("neutral")
    expect(await variant("DIRTY")).toBe("neutral")
  })

  test("Close with comment posts what was typed, then closes", async () => {
    const { container, press, calls } = mount(PULL, { comment: () => ({ url: "https://example.test/c" }), pullAction: () => ({ message: "Closed" }) })
    const box = await until(() => container.querySelector<HTMLTextAreaElement>(".gha-conversation > .gha-editor textarea"))
    box.value = "Superseded by #12."
    box.dispatchEvent(new InputEvent("input", { bubbles: true }))

    await press("Close with comment")

    await until(() => calls.some((call) => call.method === "pullAction"))
    expect(calls.filter((call) => call.method === "comment" || call.method === "pullAction")).toEqual([
      { method: "comment", input: { repo: "acme/app", number: 7, body: "Superseded by #12." } },
      { method: "pullAction", input: { repo: "acme/app", number: 7, action: "close" } },
    ])
  })

  test("a merged pull request has no merge box and nothing to close", async () => {
    const { container, text } = mount(PULL, { pull: () => ({ ...pull, state: "MERGED" }) })
    await until(() => text().includes("merged 3 commits into"))

    expect(container.querySelector(".gha-mergebox")).toBeNull()
    expect(button(container, "Close pull request")).toBeUndefined()
    expect(button(container, "Review")).toBeUndefined()
  })
})

describe("a repository's page", () => {
  /** The names of the buttons in the page's title row. */
  const titleButtons = (container: HTMLElement) =>
    [...container.querySelectorAll(".gha-pull-header .gha-pull-title button")].map((element) => element.getAttribute("aria-label"))

  test("its title row has New session, New issue and Refresh as icons, with no row of buttons under it", async () => {
    const { container } = mount(REPO)
    await until(() => titleButtons(container).includes("New session"))

    expect(titleButtons(container)).toEqual(["New session", "New issue", "Refresh"])
    expect(container.querySelector(".gha-pull-header .gha-actions")).toBeNull()
    const header = container.querySelector<HTMLElement>(".gha-pull-header")!
    for (const gone of ["Remove from list", "Add to list", "GitHub"]) expect(button(header, gone)).toBeUndefined()
  })

  test("a repository that isn't cloned offers Clone where New session would be", async () => {
    // The panel opens on its session's repository; going to another repository from there is what a link does.
    const { container, state } = mount(REPO)
    await until(() => titleButtons(container).includes("New session"))
    state.nav.go({ page: "repo", repo: "acme/elsewhere" })
    await until(() => titleButtons(container).includes("Clone"))

    expect(titleButtons(container)).toEqual(["Clone", "New issue", "Refresh"])
  })

  test("New issue opens the new issue form", async () => {
    const { container, press } = mount(REPO)

    await press("New issue", () => container.querySelector<HTMLElement>(".gha-pull-title")!)

    await until(() => document.querySelector('[role="dialog"][aria-label="New issue"]'))
  })
})

describe("a panel that OpenCode sets up again", () => {
  const again = () => {
    dispose?.()
    document.body.replaceChildren()
    return mount()
  }

  test("opens on the page it was on, with the way back still behind it", async () => {
    const first = mount()
    first.state.openPull({ repo: "acme/app", number: 7 })
    first.state.nav.replace({ ...PULL, tab: "commits" })
    await until(() => first.text().includes("Wait longer before each retry"))

    const second = again()

    await until(() => second.text().includes("Wait longer before each retry"))
    await second.press("Back")
    await until(() => second.container.querySelector(".gha-page-hidden") === null)
  })

  test("still has the comment that was being written", async () => {
    const first = mount(PULL)
    const box = await until(() => first.container.querySelector<HTMLTextAreaElement>(".gha-conversation > .gha-editor textarea"))
    box.value = "Half a thought"
    box.dispatchEvent(new InputEvent("input", { bubbles: true }))

    const second = again()

    const back = await until(() => second.container.querySelector<HTMLTextAreaElement>(".gha-conversation > .gha-editor textarea"))
    expect(back.value).toBe("Half a thought")
  })

  test("a comment that was sent is not kept as a draft", async () => {
    const first = mount(PULL, { comment: () => ({ url: "https://example.test/c" }) })
    const box = await until(() => first.container.querySelector<HTMLTextAreaElement>(".gha-conversation > .gha-editor textarea"))
    box.value = "Sent this one"
    box.dispatchEvent(new InputEvent("input", { bubbles: true }))
    await first.press("Comment")
    await until(() => first.calls.some((call) => call.method === "comment"))

    const second = again()

    const back = await until(() => second.container.querySelector<HTMLTextAreaElement>(".gha-conversation > .gha-editor textarea"))
    expect(back.value).toBe("")
  })

  test("still has the line comments waiting for a review", async () => {
    const files = {
      headSha: "0f5571e",
      comments: [],
      files: [{ path: "src/upload/retry.ts", status: "modified", additions: 1, deletions: 0, patch: "@@ -1,2 +1,3 @@\n export const tries = 3\n+export const wait = 500\n export default tries" }],
    }
    const first = mount({ ...PULL, tab: "files" }, { pullFiles: () => files })
    ;(await until(() => first.container.querySelector<HTMLButtonElement>('button[title="Comment on this line"]'))).click()
    const box = await until(() => first.container.querySelector<HTMLTextAreaElement>(".gha-diff .gha-editor textarea"))
    box.value = "Why 500?"
    box.dispatchEvent(new InputEvent("input", { bubbles: true }))
    await first.press("Add to review")
    await until(() => first.text().includes("1 pending comment"))

    const second = again()

    await until(() => second.text().includes("1 pending comment"))
  })
})

describe("a pull request's other tabs", () => {
  test("Commits lists the commits, and the tab is part of the page's address", async () => {
    const { press, state, text, called } = mount(PULL)

    await press("Commits3")

    expect(state.nav.route()).toEqual({ ...PULL, tab: "commits" })
    await until(() => text().includes("Wait longer before each retry"))
    expect(called("pullCommits")).toEqual([{ repo: "acme/app", number: 7 }])
  })

  test("changing tabs is not a page to go back through", async () => {
    const { press, state } = mount(PULL)
    await press("Commits3")
    await press("Files changed4")

    state.nav.back()

    expect(state.nav.route()).toEqual({ page: "home" })
  })

  test("the checks that passed are folded away while one is failing, and open on a press", async () => {
    const { text, press } = mount({ ...PULL, tab: "checks" })
    await until(() => text().includes("unit tests"))
    expect(text()).toContain("Failing1")
    expect(text()).not.toContain("lint")

    await press("Successful2")

    await until(() => text().includes("lint"))
  })

  test("Re-run failed runs the failed checks again", async () => {
    const { press, called } = mount({ ...PULL, tab: "checks" }, { pullAction: () => ({ message: "Re-running 1 failed workflow run" }) })

    await press("Re-run failed")

    await until(() => called("pullAction").length)
    expect(called("pullAction")).toEqual([{ repo: "acme/app", number: 7, action: "rerun-failed" }])
  })
})

describe("an issue's page", () => {
  test("it shows the description, then what happened, in order", async () => {
    const { text } = mount(ISSUE)
    await until(() => text().includes("mentioned this in"))

    const order = ["A dropped connection in the middle of an upload", "added the bug label", "self-assigned this", "I can reproduce it.", "mentioned this in"].map((part) =>
      text().indexOf(part),
    )
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(order.every((index) => index >= 0)).toBe(true)
  })

  test("Close issue closes it", async () => {
    const { press, called } = mount(ISSUE, { issueAction: () => ({ message: "Closed" }) })

    await press("Close issue")

    await until(() => called("issueAction").length)
    expect(called("issueAction")).toEqual([{ repo: "acme/app", number: 3, action: "close" }])
  })

  test("a closed issue offers to reopen", async () => {
    const { press, called } = mount(ISSUE, { issue: () => ({ ...issue, state: "CLOSED" }), issueAction: () => ({ message: "Reopened" }) })

    await press("Reopen issue")

    await until(() => called("issueAction").length)
    expect(called("issueAction")[0]).toMatchObject({ action: "reopen" })
  })

  test("the pull request that mentions it opens from its line in the timeline", async () => {
    const { container, state } = mount(ISSUE)

    ;(await until(() => container.querySelector<HTMLButtonElement>(".gha-event .gha-link"))).click()

    expect(state.nav.route()).toEqual(PULL)
  })

  test("a number that is a pull request's leads to the pull request, as GitHub's address does", async () => {
    const { state, text } = mount({ page: "issue", repo: "acme/app", number: 7 }, { issue: failed("not_found", "Issue acme/app#7 not found") })

    await until(() => state.nav.route().page === "pull")

    expect(state.nav.route()).toEqual(PULL)
    await until(() => text().includes("wants to merge"))
    state.nav.back()
    expect(state.nav.route()).toEqual({ page: "home" })
  })
})

describe("each session keeps its own page", () => {
  const entries = [
    { id: "ses_1", title: "Retry uploads", directory: "/work/retry-upload", repo: "acme/app", branch: "retry-upload", status: "idle", worktree: true, createdAt: 1, updatedAt: 5 },
    { id: "ses_issue", title: "Fix #3", directory: "/work/issue-3", repo: "acme/app", branch: "issue-3-uploads", status: "idle", worktree: true, createdAt: 1, updatedAt: 4, item: { kind: "issue", number: 3 } },
    { id: "ses_repo", title: "Spike", directory: "/work/spike", repo: "acme/app", branch: "spike", status: "idle", worktree: true, createdAt: 1, updatedAt: 3 },
    { id: "ses_chat", title: "What does the limiter do?", directory: "/home/m", status: "idle", worktree: false, createdAt: 1, updatedAt: 2 },
  ]
  const found = {
    "acme/app\nretry-upload": { repo: "acme/app", number: 7, title: "Retry the upload when the connection drops", url: "https://github.com/acme/app/pull/7", state: "OPEN", isDraft: false, checks: "failure" },
  }
  const more = { sessions: () => ({ sessions: entries }), sessionPulls: () => ({ pulls: found }), inbox: () => ({ viewer: "mona", reviewRequests: [], pulls: [], issues: [], links: {}, fetchedAt: 0 }) }

  test("a session opens on the pull request of its branch, else what it was started from, else its repository", async () => {
    const { state, route } = mount(undefined, more)
    await until(() => state.sessions().length === 4)

    await until(() => state.nav.route().page === "pull")
    expect(state.nav.route()).toEqual(PULL)
    route("ses_issue")
    expect(state.nav.route()).toEqual(ISSUE)
    route("ses_repo")
    expect(state.nav.route()).toEqual(REPO)
    route("ses_chat")
    expect(state.nav.route()).toEqual({ page: "home" })
  })

  test("two sessions keep their own pages and their own way back", async () => {
    const { state, route } = mount(undefined, more)
    await until(() => state.sessions().length === 4)
    route("ses_chat")
    state.nav.go({ page: "issue", repo: "acme/app", number: 3 })
    state.nav.go(REPO)

    route("ses_repo")
    state.nav.go(PULL)
    route("ses_chat")

    expect(state.nav.route()).toEqual(REPO)
    state.nav.back()
    expect(state.nav.route()).toEqual(ISSUE)
    route("ses_repo")
    expect(state.nav.route()).toEqual(PULL)
    state.nav.back()
    expect(state.nav.route()).toEqual(REPO)
  })

  const LIB: Route = { page: "repo", repo: "acme/lib" }

  test("selecting a session brings back its own page after another repository was opened in it", async () => {
    const { state, route } = mount(undefined, more)
    await until(() => state.sessions().length === 4)
    route("ses_repo")
    state.open(LIB)
    expect(state.nav.route()).toEqual(LIB)

    state.openSession("ses_repo")

    expect(state.nav.route()).toEqual(REPO)
    state.nav.back()
    expect(state.nav.route()).toEqual(LIB)
  })

  test("coming back to a session shows its own page, not another repository left on screen in it", async () => {
    const { state, route } = mount(undefined, more)
    await until(() => state.sessions().length === 4)
    route("ses_repo")
    state.nav.go(LIB)

    route("ses_chat")
    route("ses_repo")

    expect(state.nav.route()).toEqual(REPO)
  })

  test("a page of the session's own repository is still there when you come back or select it", async () => {
    const { state, route } = mount(undefined, more)
    await until(() => state.sessions().length === 4)
    route("ses_repo")
    state.nav.go(ISSUE)

    route("ses_chat")
    route("ses_repo")
    expect(state.nav.route()).toEqual(ISSUE)
    state.openSession("ses_repo")
    expect(state.nav.route()).toEqual(ISSUE)
  })

  test("a session shows its own page as soon as the list knows its repository", async () => {
    const { state, route } = mount(undefined, more)
    route("ses_repo")
    state.nav.go(LIB)

    await until(() => state.sessions().length === 4)

    expect(state.nav.route()).toEqual(REPO)
  })

  test("refreshing the list doesn't take a session away from another repository opened in it", async () => {
    // A fresh list on every read, as the server sends one.
    const { state, route } = mount(undefined, { ...more, sessions: () => ({ sessions: entries.map((entry) => ({ ...entry })) }) })
    await until(() => state.sessions().length === 4)
    route("ses_repo")
    state.nav.go(LIB)

    await state.loadSessions()

    expect(state.nav.route()).toEqual(LIB)
  })

  test("a chat keeps whatever page it shows", async () => {
    const { state, route } = mount(undefined, more)
    await until(() => state.sessions().length === 4)
    route("ses_chat")
    state.nav.go(LIB)

    route("ses_repo")
    route("ses_chat")

    expect(state.nav.route()).toEqual(LIB)
  })

  test("another session's page can be set without leaving the one on screen", async () => {
    const { state, route } = mount(undefined, more)
    await until(() => state.sessions().length === 4)
    route("ses_chat")

    state.goIn("ses_repo", ISSUE)

    expect(state.nav.route()).toEqual({ page: "home" })
    route("ses_repo")
    expect(state.nav.route()).toEqual(ISSUE)
    state.nav.back()
    expect(state.nav.route()).toEqual(REPO)
  })

  test("a session's page is still there after the panel is set up again", async () => {
    const first = mount(undefined, more)
    await until(() => first.state.sessions().length === 4)
    first.route("ses_chat")
    first.state.nav.go(ISSUE)
    dispose?.()
    document.body.replaceChildren()

    const second = mount(undefined, more)
    await until(() => second.state.sessions().length === 4)
    second.route("ses_repo")
    expect(second.state.nav.route()).toEqual(REPO)
    second.route("ses_chat")

    expect(second.state.nav.route()).toEqual(ISSUE)
    second.state.nav.back()
    expect(second.state.nav.route()).toEqual({ page: "home" })
  })
})

describe("what an agent's tools do to the panel", () => {
  test("open shows a page in the panel of the agent's session, and brings the panel up when that session is on screen", async () => {
    const { state, emit, shown } = mount()

    emit("open", { sessionID: "ses_1", route: ISSUE })

    expect(state.nav.route()).toEqual(ISSUE)
    expect(shown.map((entry) => entry.key)).toContain("github-app:work")
  })

  test("open for another session moves that session's panel, and leaves the one on screen alone", async () => {
    const { state, emit, route } = mount(REPO)

    emit("open", { sessionID: "ses_2", route: ISSUE })

    expect(state.nav.route()).toEqual(REPO)
    route("ses_2")
    expect(state.nav.route()).toEqual(ISSUE)
  })

  test("a prepared session gets its prompt in its message box once it is on screen, and only then", async () => {
    const { state, emit, route, composed, toasts } = mount()

    emit("prepared", { sessionID: "ses_new", title: "#3 Uploads give up too early", prompt: "Work on acme/app#3", route: ISSUE })

    expect(composed).toEqual({})
    expect(toasts.find((shown) => shown.title === "An agent prepared “#3 Uploads give up too early”")?.actions?.map((action) => action.label)).toEqual(["Open session"])
    route("ses_new")
    await until(() => composed.ses_new === "Work on acme/app#3")
    expect(state.nav.route()).toEqual(ISSUE)
    composed.ses_new = "Work on acme/app#3, and keep the old retry count"
    route("ses_1")
    route("ses_new")
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(composed.ses_new).toBe("Work on acme/app#3, and keep the old retry count")
  })
})

describe("a prepared session opened long after the agent prepared it", () => {
  afterEach(() => vi.useRealTimers())

  test("still gets its prompt, however long it waited", () => {
    vi.useFakeTimers()
    const { emit, route, composed, toasts } = mount()

    emit("prepared", { sessionID: "ses_new", title: "#3 Uploads give up too early", prompt: "Work on acme/app#3", route: ISSUE })
    vi.advanceTimersByTime(10 * 60_000)
    route("ses_new")

    expect(composed.ses_new).toBe("Work on acme/app#3")
    expect(toasts.map((shown) => shown.title)).not.toContain("Couldn't fill in the prompt")
  })
})

describe("links in what people wrote", () => {
  const link = async (container: HTMLElement, label: string) => until(() => [...container.querySelectorAll<HTMLAnchorElement>(".gha-markdown a")].find((anchor) => anchor.textContent === label))
  // jsdom has no pages to go to: a click nothing handled must end here.
  const stay = (container: HTMLElement) => container.addEventListener("click", (event) => event.preventDefault())

  test("a reference to an issue or pull request opens in the panel", async () => {
    const { container, state } = mount(PULL)

    ;(await link(container, "#12")).click()

    expect(state.nav.route()).toEqual({ page: "issue", repo: "acme/app", number: 12 })
  })

  test("a link to anywhere else is not the panel's to follow", async () => {
    const { container, state } = mount(PULL, { pull: () => ({ ...pull, body: "See [the docs](https://example.test/docs)." }) })
    stay(container)

    ;(await link(container, "the docs")).click()

    expect(state.nav.route()).toEqual(PULL)
  })

  test("with Cmd or Ctrl held, a reference is left to the app, which opens it in the browser", async () => {
    const { container, state } = mount(PULL)
    stay(container)

    ;(await link(container, "#12")).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true }))

    expect(state.nav.route()).toEqual(PULL)
  })
})

describe("a repository's page", () => {
  test("it lists the open pull requests, and the closed ones when asked", async () => {
    const { press, text, called } = mount(REPO)
    await until(() => text().includes("Share the retry helper with downloads"))
    expect(called("search")).toContainEqual({ query: "is:pr is:open", repo: "acme/app" })

    await press("Closed")

    await until(() => text().includes("First version"))
    expect(called("search")).toContainEqual({ query: "is:pr is:closed", repo: "acme/app" })
  })

  test("Issues is a tab of the page, with the repository's issues", async () => {
    const { press, state, text, called } = mount(REPO)

    await press("Issues2")

    expect(state.nav.route()).toEqual({ ...REPO, tab: "issues" })
    await until(() => text().includes("Document the upload limits"))
    expect(called("search")).toContainEqual({ query: "is:issue is:open", repo: "acme/app" })
  })

  test("a search is run in that repository", async () => {
    const { container, called } = mount(REPO)
    const box = await until(() => container.querySelector<HTMLInputElement>(".gha-view .gha-hub-search input"))
    box.value = "retry"
    box.dispatchEvent(new InputEvent("input", { bubbles: true }))

    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))

    await until(() => called("search").some((input) => input.query === "is:pr is:open retry" && input.repo === "acme/app"))
  })

  test("a pull request of the list opens in place", async () => {
    const { container, state } = mount(REPO)

    ;(await until(() => [...container.querySelectorAll<HTMLElement>(".gha-view .gha-row")].find((row) => row.textContent?.includes("Drop Node 20")))).click()

    expect(state.nav.route()).toEqual({ page: "pull", repo: "acme/app", number: 15 })
  })
})
