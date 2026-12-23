import { afterEach, describe, expect, test } from "vitest"
import type { BranchStatus } from "../../src/shared/types"
import { pull } from "../fixtures"
import { CHAT, closeAll, settled, start, startAt, until, type App, type Options } from "./host"

afterEach(closeAll)

const PULL = { page: "pull", repo: "acme/app", number: 7 } as const
const branch: BranchStatus = { directory: "/work/retry-upload", repo: "acme/app", branch: "retry-upload", defaultBranch: "main" }
const branchPull = { ...pull, checksSummary: pull.checksSummary }

/** What is in a field of the dialog. */
const value = (app: App, name: string) => (app.dialog()?.nodes.find((node) => "editor" in node.props && node.props.label === name)?.props.editor as { Text(): string } | undefined)?.Text()
/** What a choice in the dialog is set to. */
const chosen = (app: App, name: string) => app.dialog()!.nodes.find((node) => node.props.label === name && ("value" in node.props || "checked" in node.props))!.props

describe("merging", () => {
  const blocked = { ...pull, mergeStateStatus: "BLOCKED" }
  const open = async (answers: Options["answers"] = {}) => {
    const app = await startAt(PULL, { answers: { pull: () => blocked, merge: () => ({ merged: false, message: "GitHub merges it when it is ready" }), ...answers } })
    await app.press("Merge…")
    await app.shows("Method", app.dialog)
    return app
  }
  const AUTO = "Merge when ready (auto-merge)"

  test("the dialog is about the pull request it was opened for, with only the methods its repository allows", async () => {
    const app = await open()

    expect(app.dialog()!.has("Merge #7")).toBe(true)
    expect((chosen(app, "Method").options as Array<{ label: string }>).map((option) => option.label)).toEqual(["Squash and merge"])
  })

  test("auto-merge is on for a pull request that can't be merged yet, and its button says so", async () => {
    const app = await open()
    expect(chosen(app, AUTO).checked).toBe(true)

    await app.press("Enable auto-merge", app.dialog)

    await until(() => app.called("merge").length)
    expect(app.called("merge")).toEqual([{ repo: "acme/app", number: 7, method: "squash", deleteBranch: true, auto: true }])
    await until(() => !app.dialogId())
    expect(app.toasts.map((toast) => toast.title)).toContain("Auto-merge on")
  })

  test("pressing a switch, or the words beside it, turns it", async () => {
    const app = await open()

    await app.press("Merge when ready (auto-merge) GitHub merges once", app.dialog)
    expect(app.dialog()!.find("Squash and merge")).toBeDefined()

    await app.press(AUTO, app.dialog)
    expect(chosen(app, AUTO).checked).toBe(true)
  })

  test("a merge that fails says why, and can be tried again", async () => {
    const app = await open({
      merge: () => {
        throw { message: "Head branch was modified" }
      },
    })

    await app.press("Enable auto-merge", app.dialog)

    await app.shows("Head branch was modified", app.dialog)
    expect(app.dialog()!.find("Enable auto-merge")!.props.disabled).toBe(false)
  })

  test("a button that is at work can't be pressed again", async () => {
    const app = await open({ merge: () => new Promise(() => {}) })

    await app.press("Enable auto-merge", app.dialog)

    await expect(app.press("Enable auto-merge", app.dialog)).rejects.toThrow("can't be pressed")
    expect(app.called("merge")).toHaveLength(1)
  })
})

test("Agent Merge is turned on for the pull request, in its session", async () => {
  const app = await startAt(PULL, { answers: { agentMerge: (input: object) => ({ ...input, title: "", status: "watching", detail: "", attempts: 0, updatedAt: 0 }) } })
  await app.press("Agent Merge")
  await app.shows("Agent Merge for #7", app.dialog)

  await app.press("Turn on", app.dialog)

  await until(() => app.called("agentMerge").length)
  expect(app.called("agentMerge")[0]).toMatchObject({ repo: "acme/app", number: 7, sessionID: "ses_1", directory: "/work/retry-upload", fixChecks: true, merge: true, method: "squash" })
})

// Nothing starts until you press Send. The session is made in its worktree and its composer is filled in.
describe("starting a session from an issue", () => {
  const started = { directory: "/worktrees/issue-3", branch: "issue-3-uploads", title: "#3 Uploads", prompt: "Work on GitHub issue acme/app#3", sessionID: "ses_9", reused: false }
  const checkout = { directory: "/code/app", cloneTarget: "/code/app" }
  const prepare = async (answers: Options["answers"] = {}) => {
    const app = await startAt({ page: "issue", repo: "acme/app", number: 3 }, { answers: { resolveRepo: () => checkout, start: () => started, ...answers } })
    await app.press("New session")
    await app.press("Create session", app.dialog)
    return app
  }

  test("makes the session, opens it on the issue with its prompt in the message box, and sends nothing", async () => {
    const app = await prepare()

    await until(() => app.composed.ses_9 === started.prompt)
    expect(app.current()).toBe("ses_9")
    expect(app.trail()).toBe("acme/app / Issues / #3")
    expect(app.panels.ses_9.visible).toBe("github-app:work")
    expect(app.called("start")).toEqual([{ repo: "acme/app", number: 3, kind: "issue", intent: "work", agent: "build" }])
    expect(app.called("send")).toEqual([])
    expect(app.drafts).toEqual([])
    expect(app.dialogId()).toBeUndefined()
  })

  test("asks before it clones a repository that isn't on this computer, and stops when told not to", async () => {
    const app = await prepare({ resolveRepo: () => ({ cloneTarget: "~/Code/app" }), cloneRepo: () => checkout })
    expect((await until(app.question)).title).toBe("Clone acme/app?")

    app.answer(false)
    await settled()
    expect(app.called("cloneRepo")).toEqual([])
    expect(app.called("start")).toEqual([])

    await app.press("Create session", app.dialog)
    await until(app.question)
    app.answer(true)
    await until(() => app.composed.ses_9)
    expect(app.called("cloneRepo")).toEqual([{ repo: "acme/app" }])
  })
})

test("a new session in a repository gets what you wrote in its message box, and nothing is sent", async () => {
  const made = { directory: "/worktrees/flaky", branch: "flaky", title: "", prompt: "Fix the flaky upload test", sessionID: "ses_7", reused: false, repo: "acme/app" }
  const app = await start({ sessions: [CHAT], answers: { resolveRepo: () => ({ directory: "/code/app" }), newSession: () => made } })
  await app.press("New session")
  const { options } = await until(app.choosing)
  expect(options.map((option) => option.value)).toEqual(["acme/app", "acme/tools"])
  app.choose("acme/app")
  await app.type("What should the agent do?", "Fix the flaky upload test", { where: app.dialog })

  await app.press("Create session", app.dialog)

  await until(() => app.composed.ses_7 === "Fix the flaky upload test")
  expect(app.called("newSession")).toEqual([{ repo: "acme/app", workspace: "worktree", agent: "build", prompt: "Fix the flaky upload test" }])
  expect(app.called("send")).toEqual([])
})

describe("creating a pull request", () => {
  const draft = { title: "Retry uploads", body: "Closes #3", base: "main", branch: "retry-upload" }

  test("its form comes filled in from the branch, and what it opens is shown", async () => {
    const app = await start({ answers: { branch: () => branch, draftPull: () => draft, createPull: () => ({ repo: "acme/app", number: 7, url: pull.url }) } })
    await app.run("create-pull")
    await until(() => value(app, "Base branch") === "main")
    expect(value(app, "Title")).toBe("Retry uploads")
    expect(value(app, "Description")).toBe("Closes #3")
    await app.type("Title", "Retry uploads that drop", { where: app.dialog })

    await app.press("Create pull request", app.dialog)

    await until(() => !app.dialogId())
    expect(app.called("createPull")).toEqual([{ directory: "/work/retry-upload", title: "Retry uploads that drop", body: "Closes #3", base: "main", draft: false }])
    expect(app.trail()).toBe("acme/app / Pull requests / #7")
  })

  test("closing a dialog while it works leaves the next one alone", async () => {
    let done = (_: unknown) => {}
    const app = await start({ answers: { branch: () => branch, draftPull: () => draft, createPull: () => new Promise((resolve) => (done = resolve)) } })
    await app.run("create-pull")
    await until(() => value(app, "Title"))
    await app.press("Create pull request", app.dialog)
    app.dismiss()
    await app.press("Issues")
    await app.press("New issue")
    await app.type("Title", "Another thing", { where: app.dialog })

    done({ repo: "acme/app", number: 7, url: pull.url })
    await settled()

    expect(value(app, "Title")).toBe("Another thing")
  })
})

describe("an offer in the chat", () => {
  const PULL_OFFER = JSON.stringify({ action: "create-pull" })
  const card = async (status: Partial<BranchStatus>, code = PULL_OFFER) => {
    const app = await start({ answers: { branch: () => ({ ...branch, ...status }), draftPull: () => ({ title: "Retry uploads", body: "", base: "main", branch: "retry-upload" }) } })
    const chat = () => app.chat(code)
    await until(() => (chat(), app.called("branch").length))
    await settled()
    return { ...app, card: () => chat().nodes.find((node) => node.props.key === "chat-action")!.props, chat }
  }

  test("to open a pull request, on a branch with none, is a button that opens the form", async () => {
    const app = await card({})
    expect(app.card().label).toBe("Create pull request: retry-upload → main")

    await app.press("Create pull request", app.chat)

    expect(app.dialog()!.has("Create pull request")).toBe(true)
  })

  test("to open a pull request, once the branch has one, opens it instead", async () => {
    const app = await card({ pull: branchPull })
    expect(app.card().label).toBe(`Open pull request: #7 · ${pull.title}`)

    await app.press("Open pull request", app.chat)

    expect(app.trail()).toBe("acme/app / Pull requests / #7")
    expect(app.dialogId()).toBeUndefined()
  })

  test("to open a pull request, on the default branch, says why it can't and does nothing", async () => {
    const app = await card({ branch: "main" })

    expect(app.card().disabled).toBe(true)
    expect(app.card().label).toBe("Create pull request: Switch from main to a branch first")
  })

  test("to create an issue is a button that opens the form, filled in", async () => {
    const app = await card({}, JSON.stringify({ action: "create-issue", title: "Uploads retry forever", body: "Steps to reproduce" }))
    expect(app.card().label).toBe("Create issue: Uploads retry forever · acme/app")

    await app.press("Create issue", app.chat)

    expect(value(app, "Title")).toBe("Uploads retry forever")
    expect(value(app, "Description")).toBe("Steps to reproduce")
    expect(value(app, "Repository")).toBe("acme/app")
    expect(app.called("createIssue")).toEqual([])
  })

  test("that is not one the panel knows is left as code", async () => {
    const app = await start()

    expect(app.chat("{}").nodes).toEqual([])
  })
})

describe("the pull request above the message box", () => {
  const pill = async (status: Partial<BranchStatus>, answers: Options["answers"] = {}) => {
    const app = await start({ answers: { branch: () => ({ ...branch, ...status }), ...answers } })
    app.pill("pull")
    await until(() => app.called("branch").length)
    await settled()
    return app
  }

  test("offers to create one on a branch without", async () => {
    const app = await pill({})

    expect(app.pill("pull")!.label).toBe("Create pull request")
    expect((await pill({ branch: "main" })).pill("pull")).toBeUndefined()
  })

  test("says how its checks are doing, and can hand failing ones to the agent", async () => {
    const app = await pill({ pull: branchPull }, { prompt: () => ({ prompt: "Fix it." }), send: () => ({}) })
    const { label, tone, rows } = app.pill("pull")!
    expect(label).toBe("#7 · 1 failing check")
    expect(tone).toBe("danger")

    rows!.find((row) => row.label === "Fix failing checks")!.run!()

    await until(() => app.called("send").length)
    expect(app.called("send")).toEqual([{ sessionID: "ses_1", text: "Fix it." }])
  })
})

describe("the panel's commands", () => {
  test("/pr opens the pull request of the session's branch, or says that there is none", async () => {
    const app = await start({ answers: { branch: () => ({ ...branch, pull: branchPull }) } })
    await app.run("pull")
    expect(app.trail()).toBe("acme/app / Pull requests / #7")

    const without = await start({ answers: { branch: () => branch } })
    await without.run("pull")
    expect(without.toasts[0]).toMatchObject({ title: "retry-upload has no pull request" })
  })

  test("/issue takes an address, owner/name#number, or a number, and asks for one without", async () => {
    for (const named of ["https://github.com/acme/app/issues/3", "acme/app#3"]) {
      const app = await start()
      await app.run("issue", named)
      expect(app.called("issue")).toEqual([{ repo: "acme/app", number: 3 }])
      expect(app.dialog()!.has("Work on #3")).toBe(true)
    }

    const app = await start({ answers: { repository: () => ({ error: "none" }) } })
    void app.run("issue", "")
    const { options } = await until(app.choosing)
    expect(options.map((option) => option.label)).toEqual(["#3 Uploads fail for good when the connection drops", "#9 Document the upload limits"])
    app.choose("acme/app#9")
    await app.shows("Work on #9", app.dialog)
  })

  test("none is listed twice under one name", async () => {
    const app = await start()
    const slashes = app.commandSpecs.flatMap((command) => (command.slash ? [(command.slash as { name: string }).name] : []))

    expect(new Set(app.commandSpecs.map((command) => command.title)).size).toBe(app.commandSpecs.length)
    expect(new Set(slashes).size).toBe(slashes.length)
  })
})
