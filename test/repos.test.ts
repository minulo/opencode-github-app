import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { scan } from "../src/server/repos"

let root: string

/** A folder that looks like a clone of `repo` to the scan, which reads `.git/config`. */
function checkout(directory: string, repo: string) {
  mkdirSync(join(directory, ".git"), { recursive: true })
  writeFileSync(join(directory, ".git", "config"), `[remote "origin"]\n\turl = https://github.com/${repo}.git\n`)
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "gha-scan-")))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe("scan", () => {
  test("a folder reached through two spellings of a root is one checkout, at the path the file system reports", () => {
    checkout(join(root, "Code", "app"), "octo/app")
    // On a case-insensitive disk `code` already names the same folder. Elsewhere, make it a second way in.
    if (!existsSync(join(root, "code"))) symlinkSync(join(root, "Code"), join(root, "code"))

    const found = scan([join(root, "code"), join(root, "Code")])

    expect([...found]).toEqual([["octo/app", [join(root, "Code", "app")]]])
  })

  test("a root that doesn't exist is skipped", () => {
    checkout(join(root, "src", "app"), "octo/app")

    const found = scan([join(root, "missing"), join(root, "src")])

    expect([...found]).toEqual([["octo/app", [join(root, "src", "app")]]])
  })

  test("a checkout is listed under each GitHub remote it has", () => {
    const directory = join(root, "src", "fork")
    checkout(directory, "me/tool")
    writeFileSync(
      join(directory, ".git", "config"),
      `[remote "origin"]\n\turl = git@github.com:me/tool.git\n[remote "upstream"]\n\turl = https://github.com/octo/tool\n`,
    )

    const found = scan([join(root, "src")])

    expect([...found].sort()).toEqual([
      ["me/tool", [directory]],
      ["octo/tool", [directory]],
    ])
  })
})
