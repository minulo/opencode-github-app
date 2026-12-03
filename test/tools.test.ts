import { describe, expect, test } from "vitest"
import { askForChanges, CHANGE_ACTIONS, panelTools, type ToolApi } from "../src/server/tools"
import type { RepoEntry, SessionEntry } from "../src/shared/types"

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

const SESSIONS: SessionEntry[] = [
  { id: "ses_agent", title: "Tidy the list", directory: "/Users/m/OpenCode Chats", status: "running", worktree: false, createdAt: 1, updatedAt: 30 },
  { id: "ses_work", title: "Retry uploads", directory: "/work/retry-upload", repo: "acme/app", branch: "retry-upload", status: "idle", worktree: true, createdAt: 1, updatedAt: 20, idleAt: 20, viewedAt: 5 },
  { id: "ses_halt", title: "Halted", directory: "/work/halted", repo: "acme/app", branch: "halted", status: "idle", worktree: true, createdAt: 1, updatedAt: 15, idleAt: 15, viewedAt: 16, outcome: "interrupted" },
  { id: "ses_ship", title: "Shipped", directory: "/work/shipped", repo: "acme/app", branch: "shipped", status: "idle", worktree: true, createdAt: 1, updatedAt: 12, idleAt: 12, viewedAt: 13, outcome: "succeeded" },
]

/** The panel's server part as the tools see it: everything they ask for is recorded, and `refuse` turns approvals down. */
function panel(options: { refuse?: boolean } = {}) {
  const done: Array<{ method: string; input: unknown }> = []
  const asked: unknown[] = []
  const emitted: Array<{ name: string; data: unknown }> = []
  const record = (method: string) => async (...input: unknown[]) => void done.push({ method, input: input.length === 1 ? input[0] : input })
  const api: ToolApi = {
    repositories: async () => [repo("acme/app", { local: { directory: "/Users/m/Code/app" } }), repo("acme/site", { local: { directory: "/Users/m/Code/site" } }), repo("acme/docs")],
    settings: async () => ({ pinned: ["acme/docs"], removed: [] }),
    sessions: async (archived) => (archived ? [] : SESSIONS),
    pulls: async () => ({
      "acme/app\nretry-upload": { repo: "acme/app", number: 7, title: "Retry the upload", url: "https://github.com/acme/app/pull/7", state: "OPEN", isDraft: false, checks: "failure" },
    }),
    listRepo: record("listRepo"),
    addFolder: async (directory) => (done.push({ method: "addFolder", input: directory }), { repo: "acme/tool", directory }),
    archive: record("archive"),
    prepare: async (input) => (
      done.push({ method: "prepare", input }),
      { sessionID: "ses_new", title: "#3 Uploads give up too early", prompt: "Work on acme/app#3", directory: "/work/issue-3", branch: "issue-3-uploads", route: { page: "issue", repo: "acme/app", number: 3 } }
    ),
    emit: (name, data) => void emitted.push({ name, data }),
    ask: async (request) => {
      asked.push(request)
      if (options.refuse) throw new Error("The user rejected permission to use this specific tool call.")
    },
  }
  const context = { sessionID: "ses_agent", agent: "build", messageID: "msg_1", id: "call_1", signal: new AbortController().signal, progress: async () => undefined }
  const tools = panelTools(api)
  const run = async (name: string, input: unknown) => {
    const tool = tools.find((entry) => entry.name === name)
    if (!tool) throw new Error(`No tool ${name}`)
    const result = await tool.execute(input as never, context as never)
    return typeof result.content === "string" ? result.content : JSON.stringify(result.content)
  }
  return { tools, run, done, asked, emitted }
}

describe("the agent tools", () => {
  test("are seven, each with an object input and a description", () => {
    const { tools } = panel()

    expect(tools.map((tool) => tool.name)).toEqual([
      "github_app_repositories",
      "github_app_sessions",
      "github_app_add_repository",
      "github_app_remove_repository",
      "github_app_archive_session",
      "github_app_prepare_session",
      "github_app_open",
    ])
    for (const tool of tools) {
      expect((tool.input as { type?: string }).type).toBe("object")
      expect(tool.description.length).toBeGreaterThan(40)
    }
  })

  test("reading never asks: the list, what else could be added, and the sessions with their state", async () => {
    const { run, asked } = panel()

    const repositories = await run("github_app_repositories", { all: true })
    const sessions = await run("github_app_sessions", {})

    expect(asked).toEqual([])
    expect(repositories).toContain("acme/app")
    expect(repositories).toContain("acme/docs")
    expect(repositories.indexOf("acme/site")).toBeGreaterThan(repositories.indexOf("Not in the list"))
    expect(sessions).toContain("ses_work")
    expect(sessions).toContain("finished while the user was away")
    expect(sessions).toContain("pull request #7 (open, checks failing)")
  })

  test("the sessions' states say how the last run ended: stopped, or finished", async () => {
    const { run } = panel()

    const lines = (await run("github_app_sessions", {})).split("\n")

    expect(lines.find((line) => line.includes("ses_halt"))).toContain("its last run was stopped")
    expect(lines.find((line) => line.includes("ses_ship"))).toContain("; finished")
  })

  test("a change asks first, for its own action, and happens once allowed", async () => {
    const { run, asked, done } = panel()

    const text = await run("github_app_add_repository", { repo: "acme/site" })

    expect(asked).toEqual([
      expect.objectContaining({
        sessionID: "ses_agent",
        agent: "build",
        action: "github_app.add_repository",
        resources: ["acme/site"],
        save: ["*"],
        source: { type: "tool", messageID: "msg_1", id: "call_1" },
      }),
    ])
    expect(done).toEqual([{ method: "listRepo", input: ["acme/site", true] }])
    expect(text).toContain("Added acme/site")
  })

  test("every change refused does nothing, and the refusal ends the step", async () => {
    const changes: Array<[string, unknown]> = [
      ["github_app_add_repository", { repo: "acme/site" }],
      ["github_app_add_repository", { directory: "/Users/m/Code/tool" }],
      ["github_app_remove_repository", { repo: "acme/app" }],
      ["github_app_archive_session", { sessionID: "ses_work" }],
      ["github_app_prepare_session", { repo: "acme/app", issue: 3 }],
    ]
    for (const [name, input] of changes) {
      const { run, asked, done, emitted } = panel({ refuse: true })

      await expect(run(name, input)).rejects.toThrow("rejected")

      expect(asked).toHaveLength(1)
      expect(done).toEqual([])
      expect(emitted).toEqual([])
    }
    expect(CHANGE_ACTIONS).toEqual([
      "github_app.add_repository",
      "github_app.remove_repository",
      "github_app.archive_session",
      "github_app.prepare_session",
    ])
  })

  test("a tool cannot archive the session it runs in", async () => {
    const { run, asked, done } = panel()

    await expect(run("github_app_archive_session", { sessionID: "ses_agent" })).rejects.toThrow("can't archive the session it runs in")

    expect(asked).toEqual([])
    expect(done).toEqual([])
  })

  test("archive and restore name the session and leave everything in it as it is", async () => {
    const { run, done } = panel()

    expect(await run("github_app_archive_session", { sessionID: "ses_work" })).toContain("Archived “Retry uploads”")
    expect(await run("github_app_archive_session", { sessionID: "ses_work", archived: false })).toContain("Restored")

    expect(done).toEqual([
      { method: "archive", input: ["ses_work", true] },
      { method: "archive", input: ["ses_work", false] },
    ])
  })

  test("preparing a session makes it and leaves its prompt waiting in its message box: nothing is sent", async () => {
    const { run, done, emitted } = panel()

    const text = await run("github_app_prepare_session", { repo: "acme/app", issue: 3 })

    expect(done).toEqual([{ method: "prepare", input: { repo: "acme/app", issue: 3, from: "ses_agent" } }])
    expect(emitted).toEqual([
      {
        name: "prepared",
        data: { sessionID: "ses_new", title: "#3 Uploads give up too early", prompt: "Work on acme/app#3", route: { page: "issue", repo: "acme/app", number: 3 } },
      },
    ])
    expect(text).toContain("Nothing was sent")
  })

  test("a chat's handoff goes with the session it prepares, which remembers the chat it came from", async () => {
    const { run, done, tools } = panel()

    await run("github_app_prepare_session", { repo: "acme/app", prompt: "Raise the retry limit to 5.", handoff: "We agreed on 5 retries; keep the backoff." })

    expect(done).toEqual([
      { method: "prepare", input: { repo: "acme/app", prompt: "Raise the retry limit to 5.", handoff: "We agreed on 5 retries; keep the backoff.", from: "ses_agent" } },
    ])
    const prepare = tools.find((tool) => tool.name === "github_app_prepare_session")!
    expect(JSON.stringify(prepare.input)).toContain('"handoff"')
    expect(prepare.description).toMatch(/handoff/)
  })

  test("open shows a page in the panel of the agent's own session, without asking", async () => {
    const { run, asked, emitted } = panel()

    await run("github_app_open", { url: "https://github.com/acme/app/pull/7/checks" })
    await run("github_app_open", { repo: "acme/app", number: 3 })
    await expect(run("github_app_open", { url: "https://example.com/acme/app" })).rejects.toThrow("isn't a page the GitHub panel can show")

    expect(asked).toEqual([])
    expect(emitted).toEqual([
      { name: "open", data: { sessionID: "ses_agent", route: { page: "pull", repo: "acme/app", number: 7, tab: "checks" } } },
      { name: "open", data: { sessionID: "ses_agent", route: { page: "issue", repo: "acme/app", number: 3 } } },
    ])
  })

  test("input that names nothing is refused before anything is asked", async () => {
    const { run, asked } = panel()

    await expect(run("github_app_add_repository", {})).rejects.toThrow("owner/name")
    await expect(run("github_app_remove_repository", { repo: "not a repository" })).rejects.toThrow("owner/name")

    expect(asked).toEqual([])
  })
})

describe("the rules that make changes ask", () => {
  test("come right after the base rule, so the user's own rules and approvals saved with Always still win", () => {
    const base = { action: "*", resource: "*", effect: "allow" as const }
    const question = { action: "question", resource: "*", effect: "deny" as const }

    const rules = askForChanges([base, question])

    expect(rules).toEqual([base, ...CHANGE_ACTIONS.map((action) => ({ action, resource: "*", effect: "ask" })), question])
    expect(askForChanges(rules)).toEqual(rules)
  })

  test("an agent without a base rule gets them first", () => {
    expect(askForChanges([{ action: "read", resource: "*", effect: "deny" as const }])[0]).toEqual({ action: "github_app.add_repository", resource: "*", effect: "ask" })
  })
})
