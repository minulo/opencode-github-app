/** Marks the plugin's own part of a request's system prompt, so it is added once. */
export const CHAT_ACTIONS_KEY = "opencode-github-app/chat-actions"

/**
 * How an agent offers the user a pull request or an issue as a button in its reply. The panel draws a fenced
 * `github-app` block of JSON as a button, which only opens a form for the user to check and confirm. Kept short: it
 * goes with every request in a session in a GitHub repository.
 */
export const CHAT_ACTIONS = `Offering GitHub actions as buttons (opencode-github-app):
- When you have pushed a branch that has no pull request yet, or the user asks for one, end your reply with:
\`\`\`github-app
{"action": "create-pull"}
\`\`\`
- When you find a problem worth tracking that you won't fix now, or the user asks for an issue, end your reply with:
\`\`\`github-app
{"action": "create-issue", "title": "Short imperative title", "body": "What happens, where, and how to reproduce it"}
\`\`\`
The block shows as a button. Pressing it only opens a form the user checks and confirms, so offer at most one per reply, only when it fits, and never in place of doing what the user asked. Don't explain the block.`

type SystemPart = { type: "text"; text: string; metadata?: Record<string, unknown> }

/** Adds the instructions for offering GitHub actions to a request's system prompt, once. */
export function offerChatActions(system: SystemPart[]) {
  if (system.some((part) => part.metadata?.plugin === CHAT_ACTIONS_KEY)) return
  system.push({ type: "text", text: CHAT_ACTIONS, metadata: { plugin: CHAT_ACTIONS_KEY } })
}
