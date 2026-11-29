import type { MountedSession, PanelTab } from "@opencode/plugin/gui"
import { render } from "solid-js/web"
import { afterEach, describe, expect, test, vi } from "vitest"
import { agentMerge, createPull, mergePull, newIssue, newSession, startSession } from "../src/gui/actions"
import { createState } from "../src/gui/state"
import { Browser, PanelContent } from "../src/gui/window"
import type { IssueDetail, PullDetail } from "../src/shared/types"
import { button, host, until } from "./host"

const holder = vi.hoisted(() => ({ ctx: undefined as unknown }))

vi.mock("@opencode/plugin/gui", async (original) => ({ ...(await original<object>()), usePlugin: () => holder.ctx }))

const pull: PullDetail = {
  kind: "pull",
  repo: "canonical/rockcraft",
  number: 1289,
  title: "docs: make tutorials architecture-agnostic",
  url: "https://github.com/canonical/rockcraft/pull/1289",
  author: "minulo",
  isDraft: false,
  state: "OPEN",
  headRef: "issue-1280-architecture-agnostic-tutorials",
  baseRef: "main",
  updatedAt: "2026-11-27T10:00:00Z",
  checks: "failure",
  reviewDecision: "REVIEW_REQUIRED",
  additions: 56,
  deletions: 9,
  comments: 0,
  body: "Several tutorials hardcoded amd64.",
  headSha: "0f5571e",
  headRepo: "canonical/rockcraft",
  mergeable: "MERGEABLE",
  mergeStateStatus: "BLOCKED",
  labels: [],
  assignees: [],
  reviewers: [],
  changedFiles: 3,
  commits: 1,
  checkRuns: [],
  checksSummary: { passed: 34, failed: 1, pending: 0, skipped: 0, total: 35 },
  timeline: [],
  threads: [],
  mergeMethods: { merge: false, squash: true, rebase: false },
  autoMerge: false,
  viewerCanMerge: false,
}

const issue: IssueDetail = {
  kind: "issue",
  repo: "canonical/rockcraft",
  number: 1280,
  title: "Docs: tutorials assume an amd64 host",
  url: "https://github.com/canonical/rockcraft/issues/1280",
  author: "minulo",
  state: "OPEN",
  labels: [],
  updatedAt: "2026-11-21T10:00:00Z",
  comments: 0,
  body: "The platforms block breaks for arm64 readers.",
  assignees: ["minulo"],
  timeline: [],
}

const handlers = {
  settings: () => ({
    searchRoots: ["~/Code"],
    cloneRoot: "~/Code",
    branchPrefix: "issue-",
    sessionAgent: "build",
    pollSeconds: 60,
    mergeMethod: "squash",
    maxAttempts: 5,
    deleteBranch: true,
    pinned: [],
    views: [],
  }),
  agentMergeJobs: () => ({ jobs: [] }),
  pull: () => pull,
  issue: () => issue,
}

const session = { key: "sidecar:ses_1", id: "ses_1", tab: "tab_1", directory: "/Users/m/Code/rockcraft", pending: false } as unknown as MountedSession

let dispose: (() => void) | undefined

/** The plugin's state under a stand-in host, with `view` rendered into the page when given. */
function mount(view?: (ctx: never) => () => unknown, more: Record<string, (input: never) => unknown> = {}) {
  const fake = host({ ...handlers, ...more })
  holder.ctx = fake.ctx
  const container = document.createElement("div")
  document.body.append(container)
  let state!: ReturnType<typeof createState>
  dispose = render(() => {
    state = createState(fake.ctx as never)
    return view?.(fake.ctx as never)() as never
  }, container)
  return { ...fake, container, state }
}

const tab = (id: string): PanelTab => ({ id, title: id })

afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
})

describe("panel tabs", () => {
  test("a pull request tab loads and shows the pull request its id names", async () => {
    const { container, calls } = mount(() => () => <PanelContent tab={tab("pr/canonical/rockcraft/1289")} session={session} />)

    await until(() => container.textContent?.includes("docs: make tutorials architecture-agnostic"))

    expect(calls.find((call) => call.method === "pull")?.input).toMatchObject({ repo: "canonical/rockcraft", number: 1289 })
  })

  test("a pull request tab is titled with the pull request's number and title", async () => {
    const { state } = mount(() => () => <PanelContent tab={tab("pr/canonical/rockcraft/1289")} session={session} />)

    await until(() => state.titles["pr/canonical/rockcraft/1289"] === "#1289 docs: make tutorials architecture-agnostic")
  })

  test("an issue tab is titled with the issue's number and title", async () => {
    const { state } = mount(() => () => <PanelContent tab={tab("issue/canonical/rockcraft/1280")} session={session} />)

    await until(() => state.titles["issue/canonical/rockcraft/1280"] === "#1280 Docs: tutorials assume an amd64 host")
  })

  test("an issue tab loads and shows the issue its id names", async () => {
    const { container, calls } = mount(() => () => <PanelContent tab={tab("issue/canonical/rockcraft/1280")} session={session} />)

    await until(() => container.textContent?.includes("The platforms block breaks for arm64 readers."))

    expect(calls.find((call) => call.method === "issue")?.input).toMatchObject({ repo: "canonical/rockcraft", number: 1280 })
  })
})

describe("the GitHub window that opens when no session is open", () => {
  const browse = (top: { kind: "pull" | "issue"; repo: string; number: number }) => () => (
    <Browser stack={() => [{ kind: "work" }, top]} back={() => undefined} push={() => undefined} onDispose={() => undefined} />
  )

  test("shows the pull request that was opened from the list", async () => {
    const { container, calls } = mount(() => browse({ kind: "pull", repo: "canonical/rockcraft", number: 1289 }))

    await until(() => container.textContent?.includes("docs: make tutorials architecture-agnostic"))

    expect(calls.find((call) => call.method === "pull")?.input).toMatchObject({ repo: "canonical/rockcraft", number: 1289 })
  })

  test("shows the issue that was opened from the list", async () => {
    const { container, calls } = mount(() => browse({ kind: "issue", repo: "canonical/rockcraft", number: 1280 }))

    await until(() => container.textContent?.includes("The platforms block breaks for arm64 readers."))

    expect(calls.find((call) => call.method === "issue")?.input).toMatchObject({ repo: "canonical/rockcraft", number: 1280 })
  })
})

describe("pull request dialogs", () => {
  test("the merge dialog is about the pull request it was opened for", async () => {
    const { ctx, calls } = mount()

    mergePull(ctx as never, { repo: "canonical/rockcraft", number: 1289 })

    await until(() => document.querySelector('[role="dialog"]')?.textContent?.includes("Merge #1289"))
    await until(() => calls.find((call) => call.method === "pull"))
    expect(calls.find((call) => call.method === "pull")?.input).toEqual({ repo: "canonical/rockcraft", number: 1289 })
  })

  test("the Agent Merge dialog is about the pull request it was opened for", async () => {
    const { ctx } = mount()

    agentMerge(ctx as never, { repo: "canonical/rockcraft", number: 1289 }, { sessionID: "ses_1", directory: "/Users/m/Code/rockcraft" })

    await until(() => document.querySelector('[role="dialog"]')?.textContent?.includes("Agent Merge for #1289"))
  })
})

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]') ?? undefined
const lab = { repo: "minulo-lab/merge-queue-lab", number: 8 }

// The host's `normal` dialog is 368px tall whatever it holds, and a form taller than that is cut off below its first
// field. `fit` is as tall as its content.
describe("dialogs that hold a form are as tall as the form, so that every field shows", () => {
  test("new session", async () => {
    const { ctx } = mount()

    newSession(ctx as never, lab.repo)

    expect((await until(dialog)).dataset.size).toBe("fit")
  })

  test("new issue", async () => {
    const { ctx } = mount()

    newIssue(ctx as never)

    expect((await until(dialog)).dataset.size).toBe("fit")
  })

  test("start a session from an issue", async () => {
    const { ctx } = mount()

    startSession(ctx as never, { ...lab, kind: "issue", title: "Dependency Dashboard" })

    expect((await until(dialog)).dataset.size).toBe("fit")
  })

  test("merge", async () => {
    const { ctx } = mount()

    mergePull(ctx as never, { repo: "canonical/rockcraft", number: 1289 })

    expect((await until(dialog)).dataset.size).toBe("fit")
  })

  test("Agent Merge", async () => {
    const { ctx } = mount()

    agentMerge(ctx as never, { repo: "canonical/rockcraft", number: 1289 }, { sessionID: "ses_1", directory: "/Users/m/Code/rockcraft" })

    expect((await until(dialog)).dataset.size).toBe("fit")
  })

  test("review", async () => {
    const { container } = mount(() => () => <PanelContent tab={tab("pr/canonical/rockcraft/1289")} session={session} />)

    ;(await until(() => button(container, "Review"))).click()

    expect((await until(dialog)).dataset.size).toBe("fit")
  })
})

describe("a switch in a dialog is a row of its own: its name and what it does on the left, the switch on the right", () => {
  const open = async () => {
    const { ctx } = mount()
    startSession(ctx as never, { ...lab, kind: "issue", title: "Dependency Dashboard" })
    return until(dialog)
  }
  const text = (root: HTMLElement, content: string) => [...root.querySelectorAll<HTMLElement>("span")].find((element) => element.textContent === content)

  test("the row shows the name and the description once, and the switch keeps its name for screen readers", async () => {
    const root = await open()

    const row = root.querySelector<HTMLElement>(".gha-toggle")!
    expect(row.textContent).toBe("Edit the prompt before sendingOpens a draft with the prompt filled in instead of starting right away.")
    expect(row.querySelector("input")?.getAttribute("aria-label")).toBe("Edit the prompt before sending")
  })

  test("clicking the row's text flips the switch", async () => {
    const root = await open()
    expect(button(root, "Start session")).toBeDefined()

    text(root, "Edit the prompt before sending")!.click()

    await until(() => button(root, "Prepare draft"))
  })

  test("flipping the switch itself still works", async () => {
    const root = await open()

    root.querySelector<HTMLInputElement>(".gha-toggle input")!.click()

    await until(() => button(root, "Prepare draft"))
  })
})

// OpenCode 2.4.2 runs a draft it opens for a worktree's directory in the project's main checkout instead, so the
// plugin does not use app drafts for this: the session is made in the worktree and its composer is filled in.
describe("starting a session with the prompt held back for editing", () => {
  const started = {
    directory: "/worktrees/issue-8-dependency-dashboard",
    branch: "issue-8-dependency-dashboard",
    title: "#8 Dependency Dashboard",
    prompt: "Work on GitHub issue minulo-lab/merge-queue-lab#8: Dependency Dashboard",
    sessionID: "ses_9",
    reused: false,
  }
  const prepare = async () => {
    const fake = mount(undefined, { resolveRepo: () => ({ directory: "/Users/m/Code/lab", cloneTarget: "/Users/m/Code/lab" }), start: () => started })
    startSession(fake.ctx as never, { ...lab, kind: "issue", title: "Dependency Dashboard" })
    const root = await until(dialog)
    root.querySelector<HTMLInputElement>(".gha-toggle input")!.click()
    ;(await until(() => button(root, "Prepare draft"))).click()
    await until(() => fake.opened.length)
    return fake
  }

  test("the server is asked for the session without sending its prompt", async () => {
    const { calls } = await prepare()

    expect(calls.find((call) => call.method === "start")?.input).toMatchObject({ ...lab, kind: "issue", send: false })
  })

  test("the prompt goes into the composer of the new session once that session is on screen", async () => {
    const fake = await prepare()
    expect(fake.opened).toEqual([{ server: "sidecar", id: "ses_9" }])
    expect(fake.composed).toEqual({})

    fake.route("ses_9")

    await until(() => fake.composed.ses_9 === started.prompt)
  })

  test("another session on screen is left alone", async () => {
    const fake = await prepare()

    fake.route("ses_other")
    await new Promise((resolve) => setTimeout(resolve, 600))

    expect(fake.composed).toEqual({})
  })

  test("no app draft is opened", async () => {
    const { drafts } = await prepare()

    expect(drafts).toEqual([])
  })
})

describe("the create pull request dialog", () => {
  // The host's text input keeps its label for screen readers and shows none, so a field needs a label of its own.
  test("names its title and base branch fields", async () => {
    const draft = { title: "issue 8 dependency dashboard", body: "Closes #8", base: "main", branch: "issue-8-dependency-dashboard" }
    const { ctx } = mount(undefined, { draftPull: () => draft })

    createPull(ctx as never, "/worktrees/issue-8-dependency-dashboard")

    const root = await until(dialog)
    await until(() => root.querySelector<HTMLInputElement>('input[aria-label="Base branch"]')?.value === "main")
    expect([...root.querySelectorAll(".gha-field-label")].map((label) => label.textContent)).toEqual(["Title", "Description", "Base branch"])
  })
})
