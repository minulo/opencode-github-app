import { describe, expect, test } from "vitest"
import { CHAT_ACTIONS_KEY, offerChatActions } from "../src/server/chat-prompt"

describe("offerChatActions", () => {
  test("tells the agent, after the other instructions, how to offer a pull request or an issue as a button", () => {
    const system: Parameters<typeof offerChatActions>[0] = [{ type: "text", text: "You are a coding agent." }]

    offerChatActions(system)

    expect(system).toHaveLength(2)
    expect(system[1].text).toContain("```github-app")
    expect(system[1].text).toContain('{"action": "create-pull"}')
    expect(system[1].text).toContain('"action": "create-issue"')
    expect(system[1].metadata).toEqual({ plugin: CHAT_ACTIONS_KEY })
  })

  test("adds it once, however often a turn's requests come through", () => {
    const system: Parameters<typeof offerChatActions>[0] = [{ type: "text", text: "You are a coding agent." }]

    offerChatActions(system)
    offerChatActions(system)

    expect(system).toHaveLength(2)
  })
})
