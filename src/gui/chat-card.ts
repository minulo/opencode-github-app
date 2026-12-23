import ui from "@opencode/ui"
import { createPull, newIssue } from "./actions"
import type { ChatAction } from "./chat-action"
import { icon, icons, muted, text } from "./parts"
import { useState } from "./state"

type Card = { icon: IconName; label: string; detail: string; run?: () => void }

/** What an offer is now, and what pressing it does. A pull request offer follows the session's branch. */
function cardOf(action: ChatAction, directory: string | undefined): Card {
  const state = useState()
  const status = state.branch(directory)
  if (action.action === "create-issue") {
    const repo = action.repo ?? status?.repo
    return {
      icon: icons.newIssue,
      label: "Create issue",
      // The repository it goes to, once known, so the user sees where before pressing.
      detail: repo ? `${action.title} · ${repo}` : action.title,
      run: () => newIssue(repo, { title: action.title, body: action.body }),
    }
  }
  const create = { icon: icons.pull, label: "Create pull request" }
  if (!directory) return { ...create, detail: "Open this in its session" }
  if (!status) return { ...create, detail: "Checking the branch…" }
  if (!status.repo) return { ...create, detail: "This folder isn't a GitHub repository" }
  const { pull } = status
  if (pull)
    return { icon: pull.isDraft ? icons.draft : icons.pull, label: "Open pull request", detail: `#${pull.number} · ${pull.title}`, run: () => state.openPull(pull) }
  if (!status.branch || status.branch === status.defaultBranch) return { ...create, detail: `Switch from ${status.branch ?? "this commit"} to a branch first` }
  return { ...create, detail: `${status.branch} → ${status.defaultBranch ?? "main"}`, run: () => createPull(directory) }
}

/**
 * An action an agent offered in its reply, drawn as a button in the chat, as the Copilot app does. It creates a pull
 * request while the branch has none, and opens it once it does. Pressing a button only opens a form, filled in, for the
 * user to check and confirm; nothing is created from the chat itself.
 */
export function chatCard(action: ChatAction, directory: string | undefined): UiNode {
  const card = cardOf(action, directory)
  const { run } = card
  return ui.row({ w: "full" }, [
    ui.frame(
      {
        direction: "row",
        key: "chat-action",
        h: 36,
        px: 12,
        gap: 8,
        align: "center",
        radius: 8,
        shrink: true,
        minW: 0,
        borderSides: [1, 1, 1, 1],
        border: "border-weak",
        role: "button",
        label: `${card.label}: ${card.detail}`,
        help: card.detail,
        disabled: !run,
        ...(run ? { focusable: true, hover: "surface-hover" as const, press: "surface-press" as const, onPress: () => run() } : { opacity: 0.6 }),
      },
      [icon(card.icon), text(card.label, { weight: "medium", noWrap: true, color: "text-strong" }), muted(card.detail, { noWrap: true, fadeOut: true, minW: 0, shrink: true })],
    ),
  ])
}
