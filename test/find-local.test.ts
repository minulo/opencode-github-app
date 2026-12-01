import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { findLocal } from "../src/server/workspace"
import type { Settings } from "../src/shared/types"

let root: string

/** A real git checkout whose `origin` is `repo` on GitHub. */
function clone(directory: string, repo: string) {
  mkdirSync(directory, { recursive: true })
  execFileSync("git", ["init", "--quiet", directory])
  execFileSync("git", ["-C", directory, "remote", "add", "origin", `https://github.com/${repo}.git`])
  return directory
}

/** The part of the plugin context `findLocal` uses: its key-value storage, here kept in memory. */
function context(stored: Record<string, string>) {
  const values = new Map(Object.entries(stored))
  const ctx = {
    storage: {
      get: async (key: string) => values.get(key),
      set: async (key: string, value: string) => void values.set(key, value),
    },
  } as unknown as Plugin.Context
  return { ctx, values }
}

function settings(): Settings {
  return {
    searchRoots: [root],
    cloneRoot: root,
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
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "gha-local-")))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe("findLocal", () => {
  test("a remembered copy in a to-delete folder gives way to the working checkout, which is remembered instead", async () => {
    const parked = clone(join(root, "_to_delete", "app"), "octo/app")
    const working = clone(join(root, "Work", "app"), "octo/app")
    const { ctx, values } = context({ "repo/octo/app": parked })

    expect(await findLocal(ctx, "octo/app", settings())).toBe(working)
    expect(values.get("repo/octo/app")).toBe(working)
  })

  test("a remembered working checkout is kept when the repository is cloned twice", async () => {
    clone(join(root, "a", "app"), "octo/app")
    const chosen = clone(join(root, "b", "app"), "octo/app")
    const { ctx } = context({ "repo/octo/app": chosen })

    expect(await findLocal(ctx, "octo/app", settings())).toBe(chosen)
  })

  test("a remembered folder that is no longer a checkout of the repository is replaced by one that is", async () => {
    const other = clone(join(root, "moved", "app"), "octo/other")
    const working = clone(join(root, "Work", "app"), "octo/app")
    const { ctx, values } = context({ "repo/octo/app": other })

    expect(await findLocal(ctx, "octo/app", settings())).toBe(working)
    expect(values.get("repo/octo/app")).toBe(working)
  })

  test("a copy in a to-delete folder is used when it is the only checkout", async () => {
    const parked = clone(join(root, "_to_delete", "app"), "octo/app")
    const { ctx } = context({})

    expect(await findLocal(ctx, "octo/app", settings())).toBe(parked)
  })

  test("nothing is found for a repository that isn't cloned", async () => {
    clone(join(root, "Work", "app"), "octo/app")
    const { ctx } = context({})

    expect(await findLocal(ctx, "octo/missing", settings())).toBeUndefined()
  })
})
