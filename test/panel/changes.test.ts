import { execFileSync } from "node:child_process"
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { countLines, localChanges, parseNumstat } from "../../src/server/changes"
import { changesPill } from "../../src/gui/changes"
import { parseChatAction } from "../../src/gui/chat-action"
import type { BranchStatus, LocalChanges } from "../../src/shared/types"

describe("parseNumstat", () => {
  test("reads git's added and deleted line counts per file, with binary files as no lines", () => {
    expect(parseNumstat("3\t1\tsrc/a.ts\n-\t-\timg.png\n0\t5\tREADME.md\n")).toEqual([
      { path: "src/a.ts", additions: 3, deletions: 1 },
      { path: "img.png", additions: 0, deletions: 0 },
      { path: "README.md", additions: 0, deletions: 5 },
    ])
  })

  test("reads nothing from nothing", () => {
    expect(parseNumstat("")).toEqual([])
  })
})

describe("countLines", () => {
  test("counts a file's lines, with or without a line break at the end", () => {
    expect(countLines(Buffer.from("a\nb\n"))).toBe(2)
    expect(countLines(Buffer.from("a\nb"))).toBe(2)
    expect(countLines(Buffer.from(""))).toBe(0)
  })

  test("counts no lines in a binary file", () => {
    expect(countLines(Buffer.from([0x89, 0x50, 0x00, 0x0a]))).toBe(0)
  })
})

describe("localChanges", () => {
  let root: string
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "init.defaultBranch=main", ...args], { cwd: root })

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "gha-changes-")))
    git("init", "-q")
    writeFileSync(join(root, "a.txt"), "one\ntwo\n")
    git("add", "a.txt")
    git("commit", "-q", "-m", "first")
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test("counts a branch's commits, its uncommitted edits and its new files against the default branch", async () => {
    git("checkout", "-q", "-b", "feature")
    writeFileSync(join(root, "a.txt"), "one\n2\nthree\n")
    git("commit", "-q", "-am", "edit")
    writeFileSync(join(root, "a.txt"), "one\n2\nthree\nfour\n")
    writeFileSync(join(root, "new.txt"), "x\ny\nz\n")

    const changes = await localChanges(root, "origin", "main")

    expect(changes).toEqual({
      base: "main",
      additions: 6,
      deletions: 1,
      files: [
        { path: "a.txt", additions: 3, deletions: 1 },
        { path: "new.txt", additions: 3, deletions: 0 },
      ],
    })
  })

  test("finds nothing on a default branch with no edits", async () => {
    expect(await localChanges(root, "origin", "main")).toEqual({ base: "main", additions: 0, deletions: 0, files: [] })
  })
})

describe("changesPill", () => {
  const changes = (count: number): LocalChanges => {
    const files = Array.from({ length: count }, (_, index) => ({ path: `src/file-${index + 1}.ts`, additions: 10 - (index % 10), deletions: 1 }))
    return {
      base: "main",
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
      files,
    }
  }
  const status = (more: Partial<BranchStatus> = {}): BranchStatus => ({
    directory: "/work/app",
    repo: "acme/app",
    branch: "retry-upload",
    defaultBranch: "main",
    changes: { base: "main", additions: 41, deletions: 2, files: [{ path: "src/upload.ts", additions: 30, deletions: 2 }, { path: "test/upload.test.ts", additions: 11, deletions: 0 }] },
    ...more,
  })
  const run = () => ({ openFiles: vi.fn(), createPull: vi.fn(), refresh: vi.fn() })
  const pull = { repo: "acme/app", number: 7 } as BranchStatus["pull"]

  test("shows the lines a session added and deleted, like Copilot's Changes pill", () => {
    const view = changesPill(status(), run())!

    expect(view.label).toBe("Changes +41 −2")
    expect(view.title).toBe("2 files changed against main")
  })

  test("lists each file with its counts, then offers a pull request when the branch has none", () => {
    const actions = run()
    const view = changesPill(status(), actions)!

    expect(view.rows!.map((row) => [row.label, row.detail ?? ""])).toEqual([
      ["src/upload.ts", "+30 −2"],
      ["test/upload.test.ts", "+11 −0"],
      ["Create pull request", ""],
      ["Refresh", ""],
    ])
    expect(view.rows![0].run).toBeUndefined()
    view.rows!.find((row) => row.label === "Create pull request")!.run!()
    expect(actions.createPull).toHaveBeenCalled()
  })

  test("with a pull request, a file and the files row open its Files tab", () => {
    const actions = run()
    const view = changesPill(status({ pull }), actions)!

    expect(view.rows!.map((row) => row.label)).toEqual(["src/upload.ts", "test/upload.test.ts", "Open the pull request's files", "Refresh"])
    view.rows![0].run!()
    view.rows![2].run!()
    expect(actions.openFiles).toHaveBeenCalledTimes(2)
  })

  test("lists twelve files at most, and says how many more there are", () => {
    const view = changesPill(status({ changes: changes(15) }), run())!

    expect(view.rows!.filter((row) => row.label.startsWith("src/"))).toHaveLength(12)
    expect(view.rows!.some((row) => row.label === "3 more files")).toBe(true)
  })

  test("offers no pull request on the default branch", () => {
    const view = changesPill(status({ branch: "main" }), run())!

    expect(view.rows!.map((row) => row.label)).not.toContain("Create pull request")
  })

  test("doesn't show without changes, or outside a repository", () => {
    expect(changesPill(status({ changes: { base: "main", additions: 0, deletions: 0, files: [] } }), run())).toBeUndefined()
    expect(changesPill(status({ changes: undefined }), run())).toBeUndefined()
    expect(changesPill(undefined, run())).toBeUndefined()
  })
})

describe("parseChatAction", () => {
  test("reads a pull request offer", () => {
    expect(parseChatAction('{"action": "create-pull"}')).toEqual({ action: "create-pull" })
  })

  test("reads an issue offer with its title, body and repository", () => {
    expect(parseChatAction('{"action":"create-issue","title":"Uploads retry forever","body":"Steps…","repo":"acme/app"}')).toEqual({
      action: "create-issue",
      title: "Uploads retry forever",
      body: "Steps…",
      repo: "acme/app",
    })
  })

  test("refuses anything else: an issue with no title, another action, or not JSON", () => {
    expect(parseChatAction('{"action":"create-issue"}')).toBeUndefined()
    expect(parseChatAction('{"action":"merge"}')).toBeUndefined()
    expect(parseChatAction("create a pull request")).toBeUndefined()
    expect(parseChatAction('{"action":"create-issue","title":"x","repo":"not a repo"}')).toBeUndefined()
  })
})
