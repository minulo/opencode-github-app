import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { afterEach, describe, expect, test } from "vitest"
import { chatsFolder, createRepoSession, launch } from "../src/server/workspace"
import type { Settings } from "../src/shared/types"

const settings = { sessionAgent: "build" } as Settings
const prepared = {
  directory: "/worktrees/issue-8-dependency-dashboard",
  branch: "issue-8-dependency-dashboard",
  prompt: "Work on GitHub issue acme/app#8",
  title: "#8 Dependency Dashboard",
  reused: false,
}
const issue = { repo: "acme/app", number: 8, kind: "issue" as const }

/** The parts of OpenCode that `launch` uses: sessions, recorded here, and the plugin's key-value storage, in memory. */
function opencode() {
  const created: Array<{ title: string; agent: string; location: { directory: string } }> = []
  const prompts: Array<{ sessionID: string; text: string }> = []
  const stored = new Map<string, unknown>()
  const ctx = {
    session: {
      create: async (input: (typeof created)[number]) => (created.push(input), { id: `ses_${created.length}` }),
      prompt: async (input: (typeof prompts)[number]) => void prompts.push(input),
    },
    storage: {
      get: async (key: string) => stored.get(key),
      set: async (key: string, value: unknown) => void stored.set(key, value),
    },
  } as unknown as Plugin.Context
  return { ctx, created, prompts, stored }
}

describe("the session of a prepared worktree", () => {
  test("is made in the worktree, and its prompt comes back for the composer instead of being sent", async () => {
    const { ctx, created, prompts, stored } = opencode()

    const result = await launch(ctx, issue, prepared, settings)

    expect(created).toMatchObject([{ title: "#8 Dependency Dashboard", location: { directory: prepared.directory } }])
    expect(prompts).toEqual([])
    expect(result).toMatchObject({ sessionID: "ses_1", prompt: prepared.prompt, directory: prepared.directory })
    expect(stored.get("link/acme/app#8")).toMatchObject({ directory: prepared.directory, sessionID: "ses_1" })
  })

  test("sends nothing even when a panel from before asks it to", async () => {
    const { ctx, created, prompts } = opencode()

    await launch(ctx, { ...issue, send: true } as never, prepared, settings)

    expect(created).toHaveLength(1)
    expect(prompts).toEqual([])
  })

  test("a review runs with the plan agent unless another is chosen", async () => {
    const { ctx, created } = opencode()

    await launch(ctx, { repo: "acme/app", number: 9, kind: "pull", intent: "review" }, prepared, settings)
    await launch(ctx, { repo: "acme/app", number: 9, kind: "pull", intent: "review", agent: "build" }, prepared, settings)

    expect(created.map((session) => session.agent)).toEqual(["plan", "build"])
  })
})

describe("a new session in a repository", () => {
  test("is made in its checkout or worktree, tagged with the repository, and sends nothing", async () => {
    const { ctx, created, prompts } = opencode()

    const id = await createRepoSession(ctx, { repo: "acme/app", directory: "/worktrees/session-flaky-test", title: "Fix the flaky test" }, settings)

    expect(id).toBe("ses_1")
    expect(created).toMatchObject([
      { title: "Fix the flaky test", agent: "build", location: { directory: "/worktrees/session-flaky-test" }, metadata: { "github-app": { repo: "acme/app", kind: "repo" } } },
    ])
    expect(prompts).toEqual([])
  })
})

describe("the Chats folder", () => {
  let home: string | undefined

  afterEach(() => {
    if (home) rmSync(home, { recursive: true, force: true })
    home = undefined
  })

  test("is made where the setting says, and its full path comes back", async () => {
    home = mkdtempSync(join(tmpdir(), "chats-"))
    const folder = join(home, "OpenCode Chats")

    const result = await chatsFolder({ chatsFolder: folder })

    expect(result).toEqual({ directory: folder })
    expect(existsSync(folder)).toBe(true)
  })

  test("that already exists is used as it is", async () => {
    home = mkdtempSync(join(tmpdir(), "chats-"))

    expect(await chatsFolder({ chatsFolder: home })).toEqual({ directory: home })
  })
})
