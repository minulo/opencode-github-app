import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, test } from "vitest"
import { liveLinks } from "../src/server/workspace"

const worktree = mkdtempSync(join(tmpdir(), "gha-links-"))
afterAll(() => rmSync(worktree, { recursive: true, force: true }))

const link = (directory: string) => ({ directory, branch: "issue-8-dashboard", sessionID: "ses_1", updatedAt: 1 })

describe("which stored links still count", () => {
  test("a link whose worktree is on disk is kept", () => {
    expect(liveLinks({ "acme/app#8": link(worktree) })).toEqual({ "acme/app#8": link(worktree) })
  })

  test("a link whose worktree was removed is left out", () => {
    expect(liveLinks({ "acme/app#8": link(worktree), "acme/app#9": link(join(worktree, "removed")) })).toEqual({
      "acme/app#8": link(worktree),
    })
  })
})
