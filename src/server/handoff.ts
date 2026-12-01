import type { Plugin } from "@opencode/plugin"

type Storage = Plugin.Context["storage"]

/**
 * A prepared session's prompt with what the chat that prepared it decided, so the session starts where the chat
 * left off. The handoff follows the prompt, under the chat's title when it is known.
 */
export function withHandoff(prompt: string, handoff?: string, chat?: string) {
  const note = handoff?.trim()
  if (!note) return prompt
  const from = `From the chat${chat ? ` “${chat}”` : ""}:\n${note}`
  return prompt.trim() ? `${prompt}\n\n${from}` : from
}

/** Remembers that a chat started a session, so each can link to the other. */
export async function saveOrigin(storage: Storage, sessionID: string, chatID: string) {
  await storage.set(`origin/${sessionID}`, chatID)
}

/** The chat that started each session, by session id. */
export async function loadOrigins(storage: Storage) {
  const origins = new Map<string, string>()
  let after: string | undefined
  for (let page = 0; page < 20; page++) {
    const result = await storage.scan({ prefix: "origin/", after, limit: 200 })
    for (const entry of result.entries) if (typeof entry.value === "string") origins.set(entry.key.slice("origin/".length), entry.value)
    if (!result.next) break
    after = result.next
  }
  return origins
}

/** A SKILL.md file's name and description, from its header, and its instructions, without the header. */
export function readSkill(markdown: string) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(markdown)
  const header = match?.[1] ?? ""
  const field = (name: string) => {
    const value = new RegExp(`^${name}:\\s*(.*)$`, "m").exec(header)?.[1]?.trim() ?? ""
    return /^(["']).*\1$/.test(value) ? value.slice(1, -1) : value
  }
  return { name: field("name"), description: field("description"), content: markdown.slice(match?.[0].length ?? 0).replace(/^\s*\n/, "") }
}
