import type { MountedSession, PanelTab } from "@opencode/plugin/gui"
import { render } from "solid-js/web"
import { afterEach, describe, expect, test, vi } from "vitest"
import { agentMerge, mergePull } from "../src/gui/actions"
import { createState } from "../src/gui/state"
import { Browser, PanelContent } from "../src/gui/window"
import type { IssueDetail, PullDetail } from "../src/shared/types"
import { host, until } from "./host"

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
function mount(view?: (ctx: never) => () => unknown) {
  const fake = host(handlers)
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
