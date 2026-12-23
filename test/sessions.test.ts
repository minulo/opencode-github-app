import { describe, expect, test } from "vitest"
import { listed, toSessionEntry } from "../src/server/sessions"

describe("which sessions the panel lists", () => {
  test("a session of the user's own is listed", () => {
    expect(listed({ time: {} })).toBe(true)
  })

  test("an archived session is not listed", () => {
    expect(listed({ time: { archived: 1795971000000 } })).toBe(false)
  })

  test("a child session, such as a subagent's, is not listed", () => {
    expect(listed({ parentID: "ses_0", time: {} })).toBe(false)
  })
})

describe("a session as the panel lists it", () => {
  const base = {
    id: "ses_1",
    title: "Retry uploads",
    agent: "build",
    time: { created: 1_000, updated: 5_000 },
    location: { directory: "/work/app" },
  }

  test("is working while its last run started after the last one ended", () => {
    expect(toSessionEntry({ ...base, time: { ...base.time, busy: 4_000, idle: 3_000 } }, { worktree: false }).status).toBe("running")
    expect(toSessionEntry({ ...base, time: { ...base.time, busy: 4_000 } }, { worktree: false }).status).toBe("running")
  })

  test("is idle once its run ended, and carries when it ended, when it was last viewed and how the run ended", () => {
    const entry = toSessionEntry(
      { ...base, outcome: "failed", time: { ...base.time, busy: 2_000, idle: 3_000, viewed: 2_500 } },
      { worktree: true, repo: "acme/app", branch: "retry-upload" },
    )

    expect(entry).toMatchObject({
      id: "ses_1",
      title: "Retry uploads",
      directory: "/work/app",
      repo: "acme/app",
      branch: "retry-upload",
      worktree: true,
      status: "idle",
      idleAt: 3_000,
      viewedAt: 2_500,
      outcome: "failed",
      createdAt: 1_000,
      updatedAt: 3_000,
    })
    expect(entry.archived).toBeUndefined()
  })

  test("is as recent as its last run, or as itself before the first: opening it, which OpenCode also calls an update, doesn't count", () => {
    const at = (time: object) => toSessionEntry({ ...base, time: { ...base.time, ...time } }, { worktree: false }).updatedAt

    expect([at({}), at({ busy: 4_000 }), at({ busy: 4_000, idle: 4_500 })]).toEqual([1_000, 4_000, 4_500])
  })

  test("an archived session says so", () => {
    expect(toSessionEntry({ ...base, time: { ...base.time, archived: 6_000 } }, { worktree: false }).archived).toBe(true)
  })

  test("a session started from an issue or a pull request names it, and one without a title gets a name", () => {
    const entry = toSessionEntry(
      { ...base, title: undefined, metadata: { "github-app": { repo: "acme/app", number: 7, kind: "pull", intent: "work" } } },
      { worktree: false },
    )

    expect(entry.title).toBe("Untitled session")
    expect(entry.item).toEqual({ kind: "pull", number: 7, intent: "work" })
  })
})
