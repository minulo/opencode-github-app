import { afterEach, describe, expect, test } from "vitest"
import type { Route } from "../../src/gui/nav"
import type { PullDetail } from "../../src/shared/types"
import { handlers, issue, pull } from "../fixtures"
import { CHAT, closeAll, settled, start, startAt, until, type App } from "./host"

afterEach(closeAll)

const PULL: Route = { page: "pull", repo: "acme/app", number: 7 }
const ISSUE: Route = { page: "issue", repo: "acme/app", number: 3 }
const REPO: Route = { page: "repo", repo: "acme/app" }
const PULL_TRAIL = "acme/app / Pull requests / #7"
const ISSUE_TRAIL = "acme/app / Issues / #3"

const COMMENT = "Leave a comment (Markdown)"
const REPLY = "Reply (Markdown)"

const failed = (code: string, message: string) => () => {
  throw { message, data: { code } }
}

/** What is typed in the field called `name`. */
const typedIn = (app: App, name: string) => {
  const node = app.panel().nodes.find((entry) => "editor" in entry.props && entry.props.label === name)
  return node && (node.props.editor as { Text(): string }).Text()
}

const inOrder = (text: string, parts: string[]) => {
  const at = parts.map((part) => text.indexOf(part))
  expect(at.every((index) => index >= 0), parts.filter((_, index) => at[index] < 0).join(", ")).toBe(true)
  expect(at).toEqual([...at].sort((a, b) => a - b))
}

describe("going from page to page inside the panel", () => {
  test("a pull request opens in the GitHub tab, under a trail that leads back", async () => {
    const app = await start({ closed: true, sessions: [CHAT] })

    expect(app.link("https://github.com/acme/app/pull/7")).toBe(true)
    await app.shows("Retry the upload when the connection drops")

    expect(app.trail()).toBe(PULL_TRAIL)
    expect(app.panels.ses_2).toEqual({ tabs: ["github-app:work"], visible: "github-app:work" })
  })

  test("what the list already said about it is on the page at once, while the rest loads", async () => {
    const never = () => new Promise<never>(() => {})
    const app = await start({ closed: true, sessions: [CHAT], answers: { pull: never, issue: never } })
    await app.press("Pull requests")

    await app.press("Retry the upload when the connection drops")
    expect(app.panel().text).toContain("Retry the upload when the connection drops #7")

    await app.press("Back")
    await app.press("Issues")
    await app.press("Uploads fail for good when the connection drops")
    expect(app.panel().text).toContain("Uploads fail for good when the connection drops #3")
  })

  test("Back returns to home and Forward to the pull request", async () => {
    const app = await startAt(PULL)

    await app.press("Back")
    expect(app.trail()).toBe("home")

    await app.press("Forward")
    expect(app.trail()).toBe(PULL_TRAIL)
  })

  test("home is as it was left when you come back to it", async () => {
    const app = await start({ closed: true, sessions: [CHAT] })
    await app.press("Pull requests")
    await app.type("Search", "retry")
    await app.press("Share the retry helper with downloads")

    await app.press("Back")

    expect(app.tab()).toBe("Pull requests")
    expect(typedIn(app, "Search")).toBe("retry")
  })

  test("the trail's repository opens that repository's pull requests", async () => {
    const app = await startAt(PULL)

    await app.press("acme/app")

    expect(app.trail()).toBe("acme/app")
    await until(() => app.called("search").some((input) => input.repo === "acme/app" && input.query === "is:pr is:open"))
  })

  test("the page on github.com is one press away, and its address can be copied", async () => {
    const app = await startAt({ ...PULL, tab: "files" })

    await app.press("Open this page on GitHub")
    await app.press("Copy link")

    expect(app.external).toEqual(["https://github.com/acme/app/pull/7/files"])
    expect(app.copied).toEqual(["https://github.com/acme/app/pull/7/files"])
  })

  test("with no session on screen, a page opens in a window of its own", async () => {
    const app = await start({ home: true })

    app.link("https://github.com/acme/app/pull/7")

    expect(app.dialogId()).toBe("browser")
    await app.shows("wants to merge 3 commits", app.dialog)
    await app.press("Close", app.dialog)
    expect(app.dialogId()).toBeUndefined()
  })

  test("a link that is not to a page of the panel is left to OpenCode", async () => {
    const app = await start()

    for (const href of ["https://github.com/acme/app", "https://github.com/acme/app/actions", "https://example.test/acme/app/pull/7"]) expect(app.link(href)).toBe(false)
  })
})

describe("a tab of its own", () => {
  test("a pull request's tab loads it, and is titled with its number and title", async () => {
    const app = await startAt(PULL)

    await app.pick("More actions", "Open in a tab of its own")

    const instance = "pr/acme/app/7"
    expect(app.panels.ses_2.visible).toBe(`github-app:${instance}`)
    await app.shows("wants to merge 3 commits", () => app.panel(instance))
    const list = app.panelSpecs[0].list as (props: unknown, open: string[]) => Array<{ instance: string; title: string }>
    expect(list(undefined, ["work", instance]).map((tab) => tab.title)).toEqual(["GitHub", "#7 Retry the upload when the connection drops"])
  })

  test("an issue's tab does the same", async () => {
    const app = await startAt(ISSUE)

    await app.pick("More actions", "Open in a tab of its own")

    await app.shows("A dropped connection in the middle of an upload", () => app.panel("issue/acme/app/3"))
  })
})

describe("a pull request's conversation", () => {
  test("it reads top to bottom as on GitHub: description, commits, comments, reviews with their threads, events", async () => {
    const app = await startAt(PULL)
    await app.shows("mentioned this in")

    inOrder(app.panel().text, [
      "Uploads failed for good on the first dropped connection.",
      "Retry uploads three times",
      "requested a review from @hubot",
      "Tried it on a flaky connection",
      "@hubot requested changes  5h",
      "Two things before this can go in.",
      "src/upload/retry.ts:42",
      "for (let i = 0; i < attempts; i++) {",
      "What happens when `attempts` is 0?",
      "@octocat approved these changes",
      "Throw when no attempts are allowed",
      "Share the retry helper with downloads",
      "added the uploads label",
    ])
  })

  test("a settled thread is folded, and opens when its row is pressed", async () => {
    const app = await startAt(PULL)
    await app.shows("src/upload/client.ts:12")
    expect(app.panel().has("Nit: name the constant.")).toBe(false)

    await app.press("Show the conversation on src/upload/client.ts:12")

    expect(app.panel().has("Nit: name the constant.")).toBe(true)
  })

  test("when the full timeline can't be read, the comments and reviews that came with the pull request still show", async () => {
    const timeline: PullDetail["timeline"] = [{ id: "IC_1", type: "comment", author: "octocat", body: "Tried it on a flaky connection.", createdAt: "2026-11-28T10:00:00Z" }]
    const app = await startAt(PULL, { answers: { pull: () => ({ ...pull, timeline }), conversation: failed("github_api", "Not Found") } })

    await app.shows("Tried it on a flaky connection.")
    expect(app.panel().has("src/upload/retry.ts:42")).toBe(true)
  })

  test("and the page says the history is incomplete, with a way to read it again", async () => {
    let fail = true
    const conversation = (input: never) => (fail ? failed("github_api", "TLS handshake timeout")() : handlers.conversation(input))
    const app = await startAt(PULL, { answers: { conversation } })
    await app.shows("Some of this pull request's history couldn't be loaded")
    expect(app.panel().has("TLS handshake timeout")).toBe(true)

    fail = false
    await app.press("Try again")

    await until(() => !app.panel().has("couldn't be loaded"))
    expect(app.called("conversation")).toHaveLength(2)
  })

  test("Comments and reviews leaves out the commits and the events, and Everything brings them back", async () => {
    const app = await startAt(PULL)
    await app.shows("Retry uploads three times")

    await app.press("Comments and reviews")

    expect(app.panel().has("Retry uploads three times")).toBe(false)
    expect(app.panel().has("requested a review from")).toBe(false)
    expect(app.panel().has("Tried it on a flaky connection")).toBe(true)

    await app.press("Everything")
    expect(app.panel().has("Retry uploads three times")).toBe(true)
  })

  test("Reply answers the thread's first comment", async () => {
    const app = await startAt(PULL, { answers: { reply: () => ({ url: "https://example.test/r" }) } })
    await app.press("Reply")
    await app.type(REPLY, "Done in the last commit.")

    await app.press("Reply")

    await until(() => app.called("reply").length)
    expect(app.called("reply")).toEqual([{ repo: "acme/app", number: 7, commentId: 71, body: "Done in the last commit." }])
    await until(() => typedIn(app, REPLY) === undefined)
  })

  test("the box to reply in has the keyboard as soon as it opens", async () => {
    const app = await startAt(PULL)

    await app.press("Reply")

    const box = await until(() => app.panel().nodes.find((node) => node.props.label === REPLY))
    await until(() => (box.props.editor as { focused: boolean }).focused)
  })

  test("a reply or a comment that couldn't be sent stays in its box", async () => {
    const app = await startAt(PULL, { answers: { reply: failed("github_api", "TLS handshake timeout"), comment: failed("github_api", "TLS handshake timeout") } })
    await app.press("Reply")
    await app.type(REPLY, "Typed on a train.")
    await app.type(COMMENT, "Typed on a bus.")

    await app.press("Reply")
    await app.press("Comment")
    await until(() => app.toasts.length === 2)
    await settled()

    expect(typedIn(app, REPLY)).toBe("Typed on a train.")
    expect(typedIn(app, COMMENT)).toBe("Typed on a bus.")
    expect(app.toasts.map((toast) => toast.description)).toEqual(["TLS handshake timeout", "TLS handshake timeout"])
  })

  test("a comment that was sent leaves its box, unless something else was typed meanwhile", async () => {
    let arrive = (_: unknown) => {}
    const app = await startAt(PULL, { answers: { comment: () => new Promise((resolve) => (arrive = resolve)) } })
    await app.type(COMMENT, "First", { enter: true })
    await until(() => app.called("comment").length === 1)
    arrive({ url: "" })
    await until(() => typedIn(app, COMMENT) === "")

    await app.type(COMMENT, "Second", { enter: true })
    await until(() => app.called("comment").length === 2)
    await app.type(COMMENT, "Second, and more")
    arrive({ url: "" })
    await settled()
    expect(typedIn(app, COMMENT)).toBe("Second, and more")
  })

  test("Resolve conversation settles the thread", async () => {
    const app = await startAt(PULL, { answers: { resolveThread: () => ({}) } })

    await app.press("Resolve conversation")

    await until(() => app.called("resolveThread").length)
    expect(app.called("resolveThread")).toEqual([{ threadId: "T1", resolve: true }])
  })

  test("Fix with the agent sends a prompt about that one thread to the pull request's session", async () => {
    const app = await startAt(PULL, { answers: { prompt: () => ({ prompt: "Fix it." }), send: () => ({}) } })

    await app.press("Fix with the agent")

    await until(() => app.called("send").length)
    expect(app.called("prompt")).toEqual([{ repo: "acme/app", number: 7, intent: "fix-thread", directory: "/work/retry-upload", threadId: "T1" }])
    expect(app.called("send")).toEqual([{ sessionID: "ses_1", text: "Fix it." }])
  })

  /** The box that says what stands between the pull request and its merge. */
  const mergeBox = (app: App) => app.panel().within("pull:acme/app#7:mergebox")

  test("the merge box says what stands in the way, and its checks line opens the Checks tab", async () => {
    const app = await startAt(PULL)
    await until(() => mergeBox(app).nodes.length)

    inOrder(mergeBox(app).text, ["Changes requested", "1 failing check", "Failing: unit tests", "Out of date with the base branch"])

    await app.press("Show the checks")
    expect(app.tab()).toBe("Checks")
  })

  test("Update branch brings the base branch in", async () => {
    const app = await startAt(PULL, { answers: { pullAction: () => ({ message: "Updating the branch with the base branch" }) } })

    await app.press("Update branch")

    await until(() => app.called("pullAction").length)
    expect(app.called("pullAction")).toEqual([{ repo: "acme/app", number: 7, action: "update-branch" }])
  })

  test("a draft offers Ready for review where Merge would be", async () => {
    const app = await startAt(PULL, { answers: { pull: () => ({ ...pull, isDraft: true, mergeStateStatus: "DRAFT" }) } })
    await until(() => mergeBox(app).nodes.length)

    expect(mergeBox(app).buttons).toContain("Ready for review")
    expect(mergeBox(app).buttons).not.toContain("Merge…")
  })

  test("Merge is the filled button only once nothing stands in its way", async () => {
    for (const [mergeStateStatus, filled] of [["CLEAN", true], ["BLOCKED", false], ["DIRTY", false]] as const) {
      const app = await startAt(PULL, { answers: { pull: () => ({ ...pull, mergeStateStatus }) } })
      const merge = await until(() => mergeBox(app).find("Merge…"))
      expect(merge.props.fill === "surface-inverse", mergeStateStatus).toBe(filled)
    }
  })

  test("Close with comment posts what was typed, then closes", async () => {
    const app = await startAt(PULL, { answers: { comment: () => ({ url: "https://example.test/c" }), pullAction: () => ({ message: "Closed" }) } })
    await app.type(COMMENT, "Superseded by #12.")

    await app.press("Close with comment")

    await until(() => app.called("pullAction").length)
    expect(app.calls.filter((call) => call.method === "comment" || call.method === "pullAction")).toEqual([
      { method: "comment", input: { repo: "acme/app", number: 7, body: "Superseded by #12." } },
      { method: "pullAction", input: { repo: "acme/app", number: 7, action: "close" } },
    ])
  })

  test("a merged pull request has no merge box and nothing to close or review", async () => {
    const app = await startAt(PULL, { answers: { pull: () => ({ ...pull, state: "MERGED" }) } })
    await app.shows("merged 3 commits into")

    expect(mergeBox(app).nodes).toEqual([])
    for (const gone of ["Close pull request", "Reopen pull request", "Review"]) expect(app.panel().buttons).not.toContain(gone)
  })
})

describe("a pull request's other tabs", () => {
  test("Commits lists the commits", async () => {
    const app = await startAt(PULL)

    await app.press("Commits")

    await app.shows("Wait longer before each retry")
    expect(app.called("pullCommits")).toEqual([{ repo: "acme/app", number: 7 }])
  })

  test("changing tabs is not a page to go back through", async () => {
    const app = await startAt(PULL)
    await app.press("Commits")
    await app.press("Files changed")

    await app.press("Back")

    expect(app.trail()).toBe("home")
  })

  test("the checks that passed are folded away while one is failing, and open on a press", async () => {
    const app = await startAt({ ...PULL, tab: "checks" })
    await app.shows("unit tests")
    expect(app.panel().has("lint")).toBe(false)

    await app.press("Show Successful")

    expect(app.panel().has("lint")).toBe(true)
  })

  test("Re-run failed runs the failed checks again", async () => {
    const app = await startAt({ ...PULL, tab: "checks" }, { answers: { pullAction: () => ({ message: "Re-running 1 failed workflow run" }) } })

    await app.press("Re-run failed")

    await until(() => app.called("pullAction").length)
    expect(app.called("pullAction")).toEqual([{ repo: "acme/app", number: 7, action: "rerun-failed" }])
  })
})

const FILES = {
  headSha: "0f5571e",
  comments: [],
  files: [{ path: "src/upload/retry.ts", status: "modified", additions: 1, deletions: 0, patch: "@@ -1,2 +1,3 @@\n export const tries = 3\n+export const wait = 500\n export default tries" }],
}
const LINE = "Comment on this line (Markdown)"

describe("the files a pull request changes", () => {
  const files = (more: Record<string, (input: never) => unknown> = {}) => startAt({ ...PULL, tab: "files" }, { answers: { pullFiles: () => FILES, ...more } })

  test("line comments wait for a review, and are sent with it", async () => {
    const app = await files({ review: () => ({ url: "https://example.test/review" }) })
    await app.press("Comment on line 2")
    await app.type(LINE, "Why 500?")
    await app.press("Add to review")
    await app.shows("1 pending comment")

    await app.press("Review (1)")
    expect(app.dialog()!.text).toContain("1 pending line comment will be included.")
    await app.press("Request changes", app.dialog)
    await app.type("Summary", "One question.", { where: app.dialog })
    await app.press("Submit review", app.dialog)

    await until(() => app.called("review").length)
    expect(app.called("review")).toEqual([
      { repo: "acme/app", number: 7, event: "REQUEST_CHANGES", body: "One question.", comments: [{ path: "src/upload/retry.ts", side: "RIGHT", line: 2, body: "Why 500?" }] },
    ])
    await until(() => !app.dialogId() && !app.panel().has("1 pending comment"))
  })

  test("a review that couldn't be sent keeps the dialog, what was written, and the line comments", async () => {
    const app = await files({ review: failed("github_api", "Validation failed") })
    await app.press("Comment on line 2")
    await app.type(LINE, "Why 500?")
    await app.press("Add to review")
    await app.press("Review (1)")

    await app.press("Submit review", app.dialog)

    await app.shows("Validation failed", app.dialog)
    expect(app.panel().has("1 pending comment")).toBe(true)
  })

  test("a file opens in the session on screen", async () => {
    const app = await files()

    await app.press("Open the file")

    expect(app.files).toEqual([{ session: "ses_2", path: "src/upload/retry.ts" }])
  })
})

describe("an issue's page", () => {
  test("it shows the description, then what happened, in order", async () => {
    const app = await startAt(ISSUE)
    await app.shows("mentioned this in")

    inOrder(app.panel().text, ["A dropped connection in the middle of an upload", "added the bug label", "self-assigned this", "I can reproduce it.", "mentioned this in"])
  })

  test("Close issue closes it, and a closed issue offers to reopen", async () => {
    const open = await startAt(ISSUE, { answers: { issueAction: () => ({ message: "Closed" }) } })
    await open.press("Close issue")
    await until(() => open.called("issueAction").length)
    expect(open.called("issueAction")).toEqual([{ repo: "acme/app", number: 3, action: "close" }])

    const closed = await startAt(ISSUE, { answers: { issue: () => ({ ...issue, state: "CLOSED" }), issueAction: () => ({ message: "Reopened" }) } })
    await closed.press("Reopen issue")
    await until(() => closed.called("issueAction").length)
    expect(closed.called("issueAction")[0]).toMatchObject({ action: "reopen" })
  })

  test("the pull request that mentions it opens from its line in the timeline", async () => {
    const app = await startAt(ISSUE)

    await app.press("@mona mentioned this in Retry the upload")

    expect(app.trail()).toBe(PULL_TRAIL)
  })

  test("a number that is a pull request's leads to the pull request, as GitHub's address does", async () => {
    const app = await startAt({ page: "issue", repo: "acme/app", number: 7 }, { answers: { issue: failed("not_found", "Issue acme/app#7 not found") } })

    await app.shows("wants to merge")

    expect(app.trail()).toBe(PULL_TRAIL)
    await app.press("Back")
    expect(app.trail()).toBe("home")
  })
})

describe("links in what people wrote", () => {
  test("a reference to an issue or pull request opens in the panel", async () => {
    const app = await startAt(PULL)

    await app.follow("https://github.com/acme/app/issues/12")

    expect(app.trail()).toBe("acme/app / Issues / #12")
  })

  test("a link to anywhere else opens in the browser", async () => {
    const app = await startAt(PULL, { answers: { pull: () => ({ ...pull, body: "See [the docs](https://example.test/docs)." }) } })

    await app.follow("https://example.test/docs")

    expect(app.external).toEqual(["https://example.test/docs"])
    expect(app.trail()).toBe(PULL_TRAIL)
  })

  test("with Cmd or Ctrl held, a reference opens in the browser too", async () => {
    const app = await startAt(PULL)

    await app.follow("https://github.com/acme/app/issues/12", true)

    expect(app.external).toEqual(["https://github.com/acme/app/issues/12"])
    expect(app.trail()).toBe(PULL_TRAIL)
  })
})

describe("a repository's page", () => {
  const actions = (app: App) => app.panel().buttons.filter((name) => ["New session", "New issue", "Refresh", "Clone acme/elsewhere"].includes(name))

  test("it has New session, New issue and Refresh; one that isn't cloned has Clone where New session would be", async () => {
    const app = await startAt(REPO)
    await until(() => actions(app).includes("New session"))
    expect(actions(app)).toEqual(["New session", "New issue", "Refresh"])

    app.emit("open", { sessionID: CHAT.id, route: { page: "repo", repo: "acme/elsewhere" } })
    await until(() => actions(app).includes("Refresh"))
    expect(actions(app)).toEqual(["Clone acme/elsewhere", "New issue", "Refresh"])
  })

  test("New issue opens the new issue form for it", async () => {
    const app = await startAt(REPO)

    await app.press("New issue")

    expect(app.dialog()!.has("New issue")).toBe(true)
    const field = app.dialog()!.nodes.find((node) => node.props.label === "Repository")!
    expect((field.props.editor as { Text(): string }).Text()).toBe("acme/app")
  })

  test("it lists the open pull requests, and the closed ones when asked", async () => {
    const app = await startAt(REPO)
    await app.shows("Share the retry helper with downloads")
    expect(app.called("search")).toContainEqual({ query: "is:pr is:open", repo: "acme/app" })

    await app.press("Closed")

    await app.shows("First version")
    expect(app.called("search")).toContainEqual({ query: "is:pr is:closed", repo: "acme/app" })
  })

  test("Issues is a tab of the page, with the repository's issues", async () => {
    const app = await startAt(REPO)

    await app.press("Issues")

    expect(app.tab()).toBe("Issues")
    await app.shows("Document the upload limits")
    expect(app.called("search")).toContainEqual({ query: "is:issue is:open", repo: "acme/app" })
  })

  test("a search is run in that repository", async () => {
    const app = await startAt(REPO)

    await app.type("Search pull requests", "retry", { enter: true })

    await until(() => (app.panel(), app.called("search").some((input) => input.query === "is:pr is:open retry" && input.repo === "acme/app")))
  })

  test("a pull request of the list opens in place", async () => {
    const app = await startAt(REPO)

    await app.press("Drop Node 20")

    expect(app.trail()).toBe("acme/app / Pull requests / #15")
  })
})

describe("a panel that OpenCode sets up again", () => {
  test("opens on the page it was on, with the way back still behind it", async () => {
    const first = await startAt({ ...PULL, tab: "commits" })
    await first.shows("Wait longer before each retry")

    const second = await start({ closed: true, sessions: [CHAT], kept: first.memory })

    await second.shows("Wait longer before each retry")
    await second.press("Back")
    expect(second.trail()).toBe("home")
  })

  test("still has the comment that was being written, but not one that was sent", async () => {
    const answers = { comment: () => ({ url: "https://example.test/c" }) }
    const first = await startAt(PULL, { answers })
    await first.type(COMMENT, "Half a thought")

    const second = await start({ closed: true, sessions: [CHAT], answers, kept: first.memory })
    await until(() => typedIn(second, COMMENT) === "Half a thought")
    await second.press("Comment")
    await until(() => typedIn(second, COMMENT) === "")

    const third = await start({ closed: true, sessions: [CHAT], kept: second.memory })
    await until(() => typedIn(third, COMMENT) === "")
  })

  test("still has the line comments waiting for a review", async () => {
    const answers = { pullFiles: () => FILES }
    const first = await startAt({ ...PULL, tab: "files" }, { answers })
    await first.press("Comment on line 2")
    await first.type(LINE, "Why 500?")
    await first.press("Add to review")

    const second = await start({ closed: true, sessions: [CHAT], answers, kept: first.memory })

    await second.shows("1 pending comment")
    await second.shows("Why 500?")
  })
})

describe("each session keeps its own page", () => {
  const entry = { status: "idle", worktree: true, createdAt: 1 }
  const entries = [
    { ...entry, id: "ses_1", title: "Retry uploads", directory: "/work/retry-upload", repo: "acme/app", branch: "retry-upload", updatedAt: 5 },
    { ...entry, id: "ses_issue", title: "Fix #3", directory: "/work/issue-3", repo: "acme/app", branch: "issue-3-uploads", updatedAt: 4, item: { kind: "issue", number: 3 } },
    { ...entry, id: "ses_repo", title: "Spike", directory: "/work/spike", repo: "acme/app", branch: "spike", updatedAt: 3 },
    { ...entry, id: "ses_chat", title: "What does the limiter do?", directory: "/home/m", worktree: false, updatedAt: 2 },
  ]
  const found = {
    "acme/app\nretry-upload": { repo: "acme/app", number: 7, title: "Retry the upload when the connection drops", url: "https://github.com/acme/app/pull/7", state: "OPEN", isDraft: false, checks: "failure" },
  }
  // A fresh list on every read, as the server sends one.
  const answers = { sessions: () => ({ sessions: entries.map((value) => ({ ...value })) }), sessionPulls: () => ({ pulls: found }) }
  const sessions = entries.map(({ id, title, directory }) => ({ id, title, directory }))
  const LIB: Route = { page: "repo", repo: "acme/lib" }

  /** The app with the session list read, on the session `id`. */
  async function on(id: string, kept?: Record<string, unknown>) {
    const app = await start({ answers, sessions, ...(kept ? { kept } : {}) })
    await app.press("Retry uploads. Idle")
    await until(() => app.trail() === PULL_TRAIL)
    app.route(id)
    return app
  }
  const go = (app: App, sessionID: string, route: Route) => app.emit("open", { sessionID, route })

  test("a session opens on the pull request of its branch, else what it was started from, else its repository", async () => {
    const app = await on("ses_1")

    expect(app.trail()).toBe(PULL_TRAIL)
    app.route("ses_issue")
    expect(app.trail()).toBe(ISSUE_TRAIL)
    app.route("ses_repo")
    expect(app.trail()).toBe("acme/app")
    app.route("ses_chat")
    expect(app.trail()).toBe("home")
  })

  test("two sessions keep their own pages and their own way back", async () => {
    const app = await on("ses_chat")
    go(app, "ses_chat", ISSUE)
    go(app, "ses_chat", REPO)

    app.route("ses_repo")
    go(app, "ses_repo", PULL)
    app.route("ses_chat")

    expect(app.trail()).toBe("acme/app")
    await app.press("Back")
    expect(app.trail()).toBe(ISSUE_TRAIL)
    app.route("ses_repo")
    expect(app.trail()).toBe(PULL_TRAIL)
    await app.press("Back")
    expect(app.trail()).toBe("acme/app")
  })

  test("selecting a session brings back its own page after another repository was opened in it", async () => {
    const app = await on("ses_repo")
    go(app, "ses_repo", LIB)
    expect(app.trail()).toBe("acme/lib")

    await app.press("Spike. Idle")

    expect(app.trail()).toBe("acme/app")
    await app.press("Back")
    expect(app.trail()).toBe("acme/lib")
  })

  test("coming back to a session shows its own page, not another repository left on screen in it", async () => {
    const app = await on("ses_repo")
    go(app, "ses_repo", LIB)

    app.route("ses_chat")
    app.route("ses_repo")

    expect(app.trail()).toBe("acme/app")
  })

  test("a page of the session's own repository is still there when you come back or select it", async () => {
    const app = await on("ses_repo")
    go(app, "ses_repo", ISSUE)

    app.route("ses_chat")
    app.route("ses_repo")
    expect(app.trail()).toBe(ISSUE_TRAIL)
    await app.press("Spike. Idle")
    expect(app.trail()).toBe(ISSUE_TRAIL)
  })

  test("a session shows its own page as soon as the list knows its repository", async () => {
    const app = await start({ answers, sessions: [sessions[2]] })
    go(app, "ses_repo", LIB)
    expect(app.trail()).toBe("acme/lib")

    await until(() => app.trail() === "acme/app")
  })

  test("refreshing the list doesn't take a session away from another repository opened in it", async () => {
    const app = await on("ses_repo")
    go(app, "ses_repo", LIB)
    const before = app.called("sessions").length

    app.emit("changed", { scope: "sessions" })
    await app.press("Refresh")
    await until(() => app.called("sessions").length > before)
    await settled()

    expect(app.trail()).toBe("acme/lib")
  })

  test("a chat keeps whatever page it shows", async () => {
    const app = await on("ses_chat")
    go(app, "ses_chat", LIB)

    app.route("ses_repo")
    app.route("ses_chat")

    expect(app.trail()).toBe("acme/lib")
  })

  test("a session's page is still there after the panel is set up again", async () => {
    const first = await on("ses_chat")
    go(first, "ses_chat", ISSUE)

    const second = await on("ses_chat", first.memory)

    expect(second.trail()).toBe(ISSUE_TRAIL)
    await second.press("Back")
    expect(second.trail()).toBe("home")
    second.route("ses_repo")
    expect(second.trail()).toBe("acme/app")
  })
})

describe("what an agent's tools do to the panel", () => {
  test("open for another session moves that session's panel, and leaves the one on screen alone", async () => {
    const app = await startAt(REPO)

    app.emit("open", { sessionID: "ses_9", route: ISSUE })

    expect(app.trail()).toBe("acme/app")
    app.route("ses_9")
    expect(app.trail()).toBe(ISSUE_TRAIL)
  })

  test("a prepared session gets its prompt in its message box once it is on screen, and only then", async () => {
    const app = await start({ sessions: [CHAT] })

    app.emit("prepared", { sessionID: "ses_new", title: "#3 Uploads give up too early", prompt: "Work on acme/app#3", route: ISSUE })

    expect(app.composed).toEqual({})
    const toast = app.toasts.find((shown) => shown.title === "An agent prepared “#3 Uploads give up too early”")
    expect(toast?.actions?.map((action) => action.label)).toEqual(["Open session"])
    // Longer than the panel waits for a session it opens itself.
    await new Promise((resolve) => setTimeout(resolve, 300))
    app.route("ses_new")
    await until(() => app.composed.ses_new === "Work on acme/app#3")
    expect(app.trail()).toBe(ISSUE_TRAIL)

    app.composed.ses_new = "Work on acme/app#3, and keep the old retry count"
    app.route("ses_2")
    app.route("ses_new")
    await settled()
    expect(app.composed.ses_new).toBe("Work on acme/app#3, and keep the old retry count")
    expect(app.toasts.map((shown) => shown.title)).not.toContain("Couldn't fill in the prompt")
  })
})
