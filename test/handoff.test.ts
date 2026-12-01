import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import { loadOrigins, readSkill, saveOrigin, withHandoff } from "../src/server/handoff"

describe("a prepared session's prompt with the chat's handoff", () => {
  test("is the prompt, then what the chat decided, under the chat's title", () => {
    expect(withHandoff("Raise the retry limit to 5.", "We agreed on 5 retries.\nKeep the backoff.", "Uploads keep failing")).toBe(
      "Raise the retry limit to 5.\n\nFrom the chat “Uploads keep failing”:\nWe agreed on 5 retries.\nKeep the backoff.",
    )
  })

  test("is the handoff alone when there is no prompt", () => {
    expect(withHandoff("", "We agreed on 5 retries.", "Uploads keep failing")).toBe("From the chat “Uploads keep failing”:\nWe agreed on 5 retries.")
  })

  test("names no chat when its title is unknown", () => {
    expect(withHandoff("Raise the limit.", "5 retries.")).toBe("Raise the limit.\n\nFrom the chat:\n5 retries.")
  })

  test("is the prompt unchanged without a handoff", () => {
    expect(withHandoff("Raise the limit.", "  ")).toBe("Raise the limit.")
    expect(withHandoff("Raise the limit.")).toBe("Raise the limit.")
  })
})

/** Plugin storage as OpenCode keeps it: keys in order, read back a page at a time. */
function storage() {
  const values = new Map<string, unknown>()
  return {
    values,
    get: async (key: string) => values.get(key),
    set: async (key: string, value: unknown) => void values.set(key, value),
    scan: async (input: { prefix: string; after?: string; limit: number }) => {
      const keys = [...values.keys()].filter((key) => key.startsWith(input.prefix) && (!input.after || key > input.after)).sort()
      const page = keys.slice(0, input.limit)
      return { entries: page.map((key) => ({ key, value: values.get(key) })), next: keys.length > input.limit ? page.at(-1) : undefined }
    },
  }
}

describe("which chat started a session", () => {
  test("is kept, and read back for every session at once", async () => {
    const store = storage()

    await saveOrigin(store as never, "ses_new", "ses_chat")
    await saveOrigin(store as never, "ses_other", "ses_chat")

    expect(await loadOrigins(store as never)).toEqual(new Map([["ses_new", "ses_chat"], ["ses_other", "ses_chat"]]))
  })

  test("reads back past one page", async () => {
    const store = storage()
    for (let index = 0; index < 450; index++) await saveOrigin(store as never, `ses_${String(index).padStart(3, "0")}`, "ses_chat")

    expect((await loadOrigins(store as never)).size).toBe(450)
  })
})

describe("the skill the plugin gives agents", () => {
  test("has a name, a description that says when to use it, and its instructions without the header", () => {
    const skill = readSkill(readFileSync("skills/github-app-sessions/SKILL.md", "utf8"))

    expect(skill.name).toBe("github-app-sessions")
    expect(skill.description).toMatch(/^Use when /)
    expect(skill.content).not.toContain("---\nname:")
    for (const tool of ["github_app_repositories", "github_app_sessions", "github_app_prepare_session"]) expect(skill.content).toContain(tool)
  })

  test("reads the header's fields however they are quoted", () => {
    expect(readSkill('---\nname: "a-skill"\ndescription: \'Use when X.\'\n---\n\n# A skill\n\nDo X.\n')).toEqual({ name: "a-skill", description: "Use when X.", content: "# A skill\n\nDo X.\n" })
  })
})
