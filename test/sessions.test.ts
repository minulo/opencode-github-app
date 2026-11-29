import { describe, expect, test } from "vitest"
import { listed } from "../src/server/sessions"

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
