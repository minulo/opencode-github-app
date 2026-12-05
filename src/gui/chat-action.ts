/**
 * An action an agent offers in its reply, as a fenced `github-app` block of JSON, which the panel draws as a button.
 * Nothing happens until the user presses it, and then only a form opens, for them to check and confirm.
 */
export type ChatAction =
  | { action: "create-pull" }
  | { action: "create-issue"; title: string; body?: string; repo?: string }

/** The language of the fenced blocks the panel draws as actions. */
export const CHAT_ACTION_LANGUAGE = "github-app"

/** Reads a `github-app` block, or nothing when it isn't one of the actions the panel knows. */
export function parseChatAction(code: string): ChatAction | undefined {
  let value: unknown
  try {
    value = JSON.parse(code)
  } catch {
    return undefined
  }
  if (!value || typeof value !== "object") return undefined
  const input = value as Record<string, unknown>
  if (input.action === "create-pull") return { action: "create-pull" }
  if (input.action !== "create-issue") return undefined
  const title = typeof input.title === "string" ? input.title.trim() : ""
  if (!title) return undefined
  const repo = typeof input.repo === "string" ? input.repo.trim() : undefined
  if (repo !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(repo)) return undefined
  return {
    action: "create-issue",
    title,
    ...(typeof input.body === "string" && input.body.trim() ? { body: input.body } : {}),
    ...(repo ? { repo } : {}),
  }
}
