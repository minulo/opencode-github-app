import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { prepareSession } from "../src/server/workspace"

let root: string
let local: string

const git = (directory: string, ...args: string[]) => execFileSync("git", ["-C", directory, ...args], { encoding: "utf8" }).trim()

/** A plugin context running at some other project, so worktrees are made with git and not through OpenCode. */
const elsewhere = () => ({ location: { project: { id: "prj_other", canonical: root } } }) as unknown as Plugin.Context

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "gha-session-")))
  // Worktrees go under the home folder; keep them inside the test's own folder.
  vi.stubEnv("HOME", join(root, "home"))
  vi.stubEnv("USERPROFILE", join(root, "home"))
  mkdirSync(join(root, "home"))
  local = join(root, "app")
  mkdirSync(local)
  execFileSync("git", ["init", "--quiet", "--initial-branch=main", local])
  git(local, "config", "user.email", "test@example.com")
  git(local, "config", "user.name", "Test")
  writeFileSync(join(local, "README.md"), "app\n")
  git(local, "add", "README.md")
  git(local, "commit", "--quiet", "-m", "first")
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

describe("prepareSession", () => {
  test("a second session with the same name gets its own branch and worktree", async () => {
    const first = await prepareSession(elsewhere(), local, { name: "issue-session-work", start: "main" })
    const second = await prepareSession(elsewhere(), local, { name: "issue-session-work", start: "main" })

    expect(first.branch).toBe("issue-session-work")
    expect(second.branch).toBe("issue-session-work-2")
    expect(second.directory).not.toBe(first.directory)
    expect(git(first.directory, "rev-parse", "--abbrev-ref", "HEAD")).toBe("issue-session-work")
    expect(git(second.directory, "rev-parse", "--abbrev-ref", "HEAD")).toBe("issue-session-work-2")
  })

  test("a name left over from a session whose worktree is gone is not picked up again", async () => {
    git(local, "branch", "issue-session-work")
    writeFileSync(join(local, "old.txt"), "old work\n")
    git(local, "add", "old.txt")
    git(local, "commit", "--quiet", "-m", "second")

    const session = await prepareSession(elsewhere(), local, { name: "issue-session-work", start: "main" })

    expect(session.branch).toBe("issue-session-work-2")
    expect(git(session.directory, "rev-parse", "HEAD")).toBe(git(local, "rev-parse", "main"))
  })

  test("the new branch starts at the commit it was asked to start from", async () => {
    const start = git(local, "rev-parse", "HEAD")
    writeFileSync(join(local, "later.txt"), "later\n")
    git(local, "add", "later.txt")
    git(local, "commit", "--quiet", "-m", "later")

    const session = await prepareSession(elsewhere(), local, { name: "fix-typo", start })

    expect(git(session.directory, "rev-parse", "HEAD")).toBe(start)
    expect(session.directory.startsWith(join(root, "home"))).toBe(true)
  })

  test("a branch asked for by name is checked out as it is when no worktree has it", async () => {
    git(local, "branch", "feature/login")

    const session = await prepareSession(elsewhere(), local, { name: "feature/login", branch: "feature/login", start: "main" })

    expect(session.branch).toBe("feature/login")
    expect(git(session.directory, "rev-parse", "--abbrev-ref", "HEAD")).toBe("feature/login")
  })

  test("a branch asked for by name that a worktree already has open is reused there", async () => {
    const first = await prepareSession(elsewhere(), local, { name: "feature/login", branch: "feature/login", start: "main" })

    const again = await prepareSession(elsewhere(), local, { name: "feature/login", branch: "feature/login", start: "main" })

    expect(again).toEqual({ directory: first.directory, branch: "feature/login", reused: true })
  })
})
