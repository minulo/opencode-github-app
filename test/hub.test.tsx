import { render } from "solid-js/web"
import { afterEach, describe, expect, test, vi } from "vitest"
import { Hub } from "../src/gui/hub"
import { createState } from "../src/gui/state"
import type { Inbox, Item, PullSummary, Repositories, SessionEntry, Settings } from "../src/shared/types"
import { button, host, until } from "./host"

const holder = vi.hoisted(() => ({ ctx: undefined as unknown }))

// The panel's components ask the host for their context. Here the stand-in answers.
vi.mock("@opencode/plugin/gui", async (original) => ({ ...(await original<object>()), usePlugin: () => holder.ctx }))

const pull = (fields: Partial<PullSummary> = {}): PullSummary => ({
  kind: "pull",
  repo: "canonical/rockcraft",
  number: 1289,
  title: "docs: make tutorials architecture-agnostic",
  url: "https://github.com/canonical/rockcraft/pull/1289",
  author: "minulo",
  isDraft: false,
  state: "OPEN",
  headRef: "issue-1280-tutorials",
  baseRef: "main",
  updatedAt: "2026-11-27T10:00:00Z",
  checks: "failure",
  reviewDecision: "REVIEW_REQUIRED",
  additions: 56,
  deletions: 9,
  comments: 2,
  ...fields,
})

const session = (id: string, fields: Partial<SessionEntry> = {}): SessionEntry => ({
  id,
  title: `Session ${id}`,
  directory: `/work/${id}`,
  status: "idle",
  worktree: false,
  createdAt: 1_000,
  updatedAt: 1_000,
  ...fields,
})

const inbox = (pulls: PullSummary[] = []): Inbox => ({ viewer: "minulo", reviewRequests: [], pulls, issues: [], links: {}, fetchedAt: Date.now() })

const repositories: Repositories = {
  viewer: "minulo",
  accessible: 1,
  complete: false,
  fetchedAt: Date.now(),
  repos: [
    {
      repo: "canonical/rockcraft",
      url: "https://github.com/canonical/rockcraft",
      isPrivate: false,
      isFork: false,
      isArchived: false,
      sources: ["contributed", "local"],
      pinned: false,
      sessions: 0,
      local: { directory: "/Users/m/Code/rockcraft", branch: "main" },
    },
  ],
}

const settings: Settings = {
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

/** What a healthy plugin answers; a test replaces the methods it is about. */
const healthy = {
  status: () => ({ ok: true, gh: "/opt/homebrew/bin/gh", version: "2.97.0", user: "minulo" }),
  settings: () => settings,
  agentMergeJobs: () => ({ jobs: [] }),
  inbox: () => inbox(),
  repositories: () => repositories,
  sessions: () => ({ sessions: [] as SessionEntry[] }),
  search: () => ({ items: [] as Item[] }),
}

let dispose: (() => void) | undefined

function mount(handlers: Record<string, (input: never) => unknown>) {
  localStorage.clear()
  const fake = host({ ...healthy, ...handlers })
  holder.ctx = fake.ctx
  const container = document.createElement("div")
  document.body.append(container)
  const picked: Item[] = []
  dispose = render(() => {
    createState(fake.ctx as never)
    return <Hub onOpen={(item) => picked.push(item)} />
  }, container)
  return { ...fake, container, picked }
}

afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
})

describe("Hub", () => {
  test("the Sessions view shows chats, and each repository's sessions with the pull request of their branch", async () => {
    const { container } = mount({
      inbox: () => inbox([pull()]),
      sessions: () => ({
        sessions: [
          session("chat", { title: "Merge queue lab" }),
          session("work", { title: "Fix the tutorials", repo: "canonical/rockcraft", branch: "issue-1280-tutorials" }),
        ],
      }),
    })

    await until(() => container.textContent?.includes("Fix the tutorials"))

    const text = container.textContent ?? ""
    expect(text).toContain("Chats")
    expect(text).toContain("Merge queue lab")
    expect(text).toContain("rockcraft")
    await until(() => container.querySelector(".gha-pull-chip")?.textContent?.includes("#1289"))
  })

  test("a cloned repository without sessions is not in the list, and Add repository offers it", async () => {
    const { container } = mount({})

    await until(() => container.textContent?.includes("No sessions yet."))
    expect(container.textContent).not.toContain("rockcraft")

    button(container, "Add repository")!.click()

    const picker = await until(() => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Add a repository"]'))
    await until(() => picker.textContent?.includes("canonical/rockcraft"))
  })

  test("Pull requests opens on Authored by me, and a chip loads its own GitHub search", async () => {
    const { container, calls, picked } = mount({
      search: ((input: { query: string }) => ({
        items: input.query.includes("review-requested") ? [pull({ number: 80, title: "fix(docs): remove rst2html" })] : [pull()],
      })) as never,
    })

    button(container, "Pull requests")!.click()
    await until(() => container.textContent?.includes("docs: make tutorials architecture-agnostic"))
    button(container, "Review requests")!.click()
    await until(() => container.textContent?.includes("fix(docs): remove rst2html"))

    expect(calls.filter((call) => call.method === "search").map((call) => call.input)).toEqual([
      { query: "is:open is:pr author:@me" },
      { query: "is:open is:pr review-requested:@me" },
    ])

    container.querySelector<HTMLElement>(".gha-row")!.click()
    expect(picked.map((item) => item.number)).toEqual([80])
  })

  test("a pull request's row shows its labels, and the lines it adds and removes", async () => {
    const labels = [
      { name: "Libraries: Out of sync", color: "d73a4a" },
      { name: "help wanted", color: "008672" },
    ]
    const { container } = mount({ search: (() => ({ items: [pull({ labels })] })) as never })

    button(container, "Pull requests")!.click()

    const row = await until(() => [...container.querySelectorAll<HTMLElement>(".gha-row")].find((element) => element.textContent?.includes("architecture-agnostic")))
    expect([...row.querySelectorAll(".gha-label")].map((label) => label.textContent)).toEqual(["Libraries: Out of sync", "help wanted"])
    expect((row.querySelector<HTMLElement>(".gha-label")!.style.getPropertyValue("--gha-label"))).toBe("#d73a4a")
    const changes = row.querySelector<HTMLElement>(".gha-diffstat")!
    expect([...changes.children].map((part) => part.textContent)).toEqual(["+56", "−9"])
    expect(changes.getAttribute("title")).toBe("56 lines added, 9 removed")
  })

  test("a pull request's row shows who worked on its branch, three faces then how many more, with initials when a picture fails", async () => {
    const contributors = ["minulo", "weiiwang01", "Thanhphan1147", "DeeKay3"].map((login) => ({ login, name: login, avatar: `https://avatars.githubusercontent.com/${login}` }))
    const { container } = mount({ search: (() => ({ items: [pull({ contributors })] })) as never })

    button(container, "Pull requests")!.click()

    const row = await until(() => [...container.querySelectorAll<HTMLElement>(".gha-row")].find((element) => element.textContent?.includes("architecture-agnostic")))
    const pile = row.querySelector<HTMLElement>(".gha-facepile")!
    expect([...pile.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual(contributors.slice(0, 3).map((person) => person.avatar))
    expect(pile.querySelector(".gha-avatar-more")?.textContent).toBe("+1")
    expect(pile.getAttribute("title")).toBe("@minulo, @weiiwang01, @Thanhphan1147, @DeeKay3")

    pile.querySelector("img")!.dispatchEvent(new Event("error"))

    await until(() => pile.querySelector(".gha-avatar-initials")?.textContent === "MI")
    expect(pile.querySelectorAll("img")).toHaveLength(2)
  })

  test("past three labels, a row shows how many more, and names them on hover", async () => {
    const labels = ["bug", "docs", "ci", "Libraries: OK", "help wanted"].map((name) => ({ name, color: "888888" }))
    const { container } = mount({ search: (() => ({ items: [pull({ labels })] })) as never })

    button(container, "Pull requests")!.click()

    const row = await until(() => [...container.querySelectorAll<HTMLElement>(".gha-row")].find((element) => element.textContent?.includes("architecture-agnostic")))
    expect([...row.querySelectorAll(".gha-label")].map((label) => label.textContent)).toEqual(["bug", "docs", "ci"])
    const more = row.querySelector<HTMLElement>(".gha-label-more")!
    expect(more.textContent).toBe("+2")
    expect(more.getAttribute("title")).toBe("Libraries: OK, help wanted")
  })

  test("a list that fails shows why with a retry, and the retry loads it", async () => {
    let attempts = 0
    const { container } = mount({
      search: (() => {
        if (attempts++ === 0) throw { _tag: "RpcError", type: "failed", message: "API rate limit exceeded", data: { code: "command_failed" } }
        return { items: [pull()] }
      }) as never,
    })

    button(container, "Pull requests")!.click()
    await until(() => container.textContent?.includes("API rate limit exceeded"))
    expect(container.textContent).toContain(`Couldn't load "Authored by me".`)

    button(container, "Try again")!.click()

    await until(() => container.textContent?.includes("docs: make tutorials architecture-agnostic"))
    expect(container.textContent).not.toContain("API rate limit exceeded")
  })

  test("Issues lists what GitHub returns for Assigned to me and leaves pull requests out", async () => {
    const issue: Item = {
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
    }
    const { container, calls } = mount({ search: (() => ({ items: [issue, pull()] })) as never })

    button(container, "Issues")!.click()

    await until(() => container.textContent?.includes("Docs: tutorials assume an amd64 host"))
    expect(container.textContent).not.toContain("docs: make tutorials architecture-agnostic")
    expect(calls.find((call) => call.method === "search")?.input).toEqual({ query: "is:open is:issue assignee:@me" })
  })

  test("when the GitHub CLI isn't ready, the panel says how to fix it instead of showing empty lists", async () => {
    const { container } = mount({ status: () => ({ ok: false, error: "gh: command not found" }) })

    await until(() => container.textContent?.includes("The GitHub CLI isn't ready."))

    expect(container.textContent).toContain("gh: command not found")
    expect(container.textContent).toContain("gh auth login")
    expect(container.querySelector(".gha-hub-search")).toBeNull()
  })

  test("New chat in the Sessions tab's Chats group opens a draft in the Chats folder, and the header has none", async () => {
    const { container, drafts } = mount({ chatsFolder: () => ({ directory: "/Users/m/OpenCode Chats" }) })
    const chats = () => container.querySelector<HTMLElement>(".gha-chats .gha-folder-header")

    ;(await until(() => chats() && button(chats()!, "New chat"))).click()
    expect(button(container.querySelector<HTMLElement>(".gha-hub-header")!, "New chat")).toBeUndefined()

    await until(() => drafts.length)
    expect(drafts).toEqual([{ server: "sidecar", directory: "/Users/m/OpenCode Chats", prompt: "" }])
  })

  test("a plugin that is still loading when the panel asks is asked again, so the view fills in", async () => {
    let asked = 0
    const { container } = mount({
      sessions: (() => {
        if (asked++ === 0) throw { _tag: "RpcError", type: "rpc.unavailable", message: "RPC is unavailable: github-app" }
        return { sessions: [session("late", { title: "Valkey library investigation" })] }
      }) as never,
    })

    await until(() => container.textContent?.includes("Valkey library investigation"))

    expect(asked).toBe(2)
  })
})
