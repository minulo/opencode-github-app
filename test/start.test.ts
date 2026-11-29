import type { Plugin } from "@opencode/plugin"
import { describe, expect, test } from "vitest"
import { launch } from "../src/server/workspace"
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
  test("with the prompt held back for editing, the session is still created in the worktree and nothing is sent", async () => {
    const { ctx, created, prompts, stored } = opencode()

    const result = await launch(ctx, { ...issue, send: false }, prepared, settings)

    expect(created).toMatchObject([{ title: "#8 Dependency Dashboard", location: { directory: prepared.directory } }])
    expect(prompts).toEqual([])
    expect(result).toMatchObject({ sessionID: "ses_1", prompt: prepared.prompt, directory: prepared.directory })
    expect(stored.get("link/acme/app#8")).toMatchObject({ directory: prepared.directory, sessionID: "ses_1" })
  })

  test("asked to start right away, the prompt goes to that session", async () => {
    const { ctx, created, prompts } = opencode()

    const result = await launch(ctx, { ...issue, send: true }, prepared, settings)

    expect(created).toHaveLength(1)
    expect(prompts).toEqual([{ sessionID: "ses_1", text: prepared.prompt }])
    expect(result.sessionID).toBe("ses_1")
  })

  test("a review runs with the plan agent unless another is chosen", async () => {
    const { ctx, created } = opencode()

    await launch(ctx, { repo: "acme/app", number: 9, kind: "pull", intent: "review", send: true }, prepared, settings)
    await launch(ctx, { repo: "acme/app", number: 9, kind: "pull", intent: "review", agent: "build", send: true }, prepared, settings)

    expect(created.map((session) => session.agent)).toEqual(["plan", "build"])
  })
})
