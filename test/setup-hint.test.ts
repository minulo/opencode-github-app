import { describe, expect, test } from "vitest"
import { hint } from "../scripts/setup-hint.mjs"

describe("what setup tells a new contributor to add to OpenCode's config", () => {
  test("it gives the plugin folder as a line that can be pasted into the config", () => {
    expect(hint("/home/m/code/opencode-github-app")).toContain('"plugins": ["/home/m/code/opencode-github-app"]')
  })

  test("a Windows folder is written the way JSON needs it", () => {
    expect(hint("C:\\code\\opencode-github-app")).toContain('"plugins": ["C:\\\\code\\\\opencode-github-app"]')
  })

  test("it names the config file", () => {
    expect(hint("/x")).toContain("~/.config/opencode/opencode.jsonc")
  })
})
