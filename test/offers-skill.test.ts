import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import { readSkill } from "../src/server/handoff"
import { SKILL_FILES } from "../src/server/skills"

describe("the github-app-offers skill", () => {
  const skill = readSkill(readFileSync("skills/github-app-offers/SKILL.md", "utf8"))

  test("is one of the skills the plugin adds, beside github-app-sessions", () => {
    expect(SKILL_FILES.map((file) => file.split("/").at(-2))).toEqual(["github-app-sessions", "github-app-offers"])
  })

  // Every provider lists skills with their descriptions, the Claude Agent one included, while only OpenCode's own
  // requests carry a plugin's system prompt. So the description alone has to say what to write.
  test("says in its description when to offer, and the block to write", () => {
    expect(skill.name).toBe("github-app-offers")
    expect(skill.description).toContain("github-app")
    expect(skill.description).toContain('{"action":"create-pull"}')
    expect(skill.description).toContain('"action":"create-issue"')
    expect(skill.description.length).toBeLessThan(400)
  })

  test("spells out both blocks, and that pressing one only opens a form", () => {
    expect(skill.content).toContain('```github-app\n{"action": "create-pull"}\n```')
    expect(skill.content).toContain('"action": "create-issue"')
    expect(skill.content).toContain("form")
  })
})
