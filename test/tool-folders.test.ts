import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { toolFolders } from "../src/server/exec"

const DESKTOP = "/usr/bin:/bin:/usr/sbin:/sbin"
const TOOLS = "/Library/Developer/CommandLineTools/usr/bin"

/** The folder whose git a child process starts, on a Mac with a git in each of `gits`. */
const gitFrom = (path: string, gits: string[], platform: NodeJS.Platform = "darwin") => {
  const exists = (file: string) => gits.some((folder) => join(folder, "git") === file)
  return toolFolders(path, platform, exists).find((folder) => gits.includes(folder))
}

describe("which git runs", () => {
  it("is Homebrew's, though a desktop app's PATH has Apple's first", () => {
    expect(gitFrom(DESKTOP, ["/usr/bin", "/opt/homebrew/bin"])).toBe("/opt/homebrew/bin")
    expect(gitFrom(DESKTOP, ["/usr/bin", "/usr/local/bin", TOOLS])).toBe("/usr/local/bin")
  })

  it("is the first of your own PATH that isn't Apple's", () => {
    expect(gitFrom("/usr/bin:/nix/bin:/opt/homebrew/bin", ["/usr/bin", "/opt/homebrew/bin", "/nix/bin"])).toBe("/nix/bin")
  })

  it("is the Command Line Tools' when there is no other, and Apple's as the last resort", () => {
    expect(gitFrom(DESKTOP, ["/usr/bin", TOOLS])).toBe(TOOLS)
    expect(gitFrom(DESKTOP, ["/usr/bin"])).toBe("/usr/bin")
  })

  it("stays the PATH's on other systems", () => {
    expect(gitFrom(DESKTOP, ["/usr/bin", "/usr/local/bin"], "linux")).toBe("/usr/bin")
  })

  it("loses no folder and lists none twice", () => {
    const folders = toolFolders(DESKTOP, "darwin", (file) => file === "/opt/homebrew/bin/git")
    expect(folders[0]).toBe("/opt/homebrew/bin")
    expect(new Set(folders).size).toBe(folders.length)
    expect(folders).toEqual(expect.arrayContaining(DESKTOP.split(":")))
  })
})
