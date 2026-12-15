import { createMemo, Show } from "solid-js"
import { usePlugin, type IconName } from "@opencode/plugin/gui"
import type { definition } from "./definition"
import type { ChatAction } from "./chat-action"
import { createPull, newIssue } from "./actions"
import { useState } from "./state"

type CardView = { icon: IconName; label: string; detail?: string; run?: () => void }

/**
 * An action an agent offered in its reply, drawn as a button in the chat, as the Copilot app does. A pull request offer
 * follows the session's branch: it creates one while the branch has none, and opens it once it does. Pressing a button
 * only opens a form, filled in, for the user to check and confirm; nothing is created from the chat itself.
 */
export function ChatActionCard(props: { action: ChatAction; directory?: string }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const status = () => state.branch(props.directory)

  const view = createMemo((): CardView => {
    const action = props.action
    if (action.action === "create-issue") {
      const repo = action.repo ?? status()?.repo
      return {
        icon: ctx.icons.newIssue,
        label: "Create issue",
        // The repository it goes to, once known, so the user sees where before pressing.
        detail: repo ? `${action.title} · ${repo}` : action.title,
        run: () => newIssue(ctx, repo, { title: action.title, body: action.body }),
      }
    }
    const directory = props.directory
    const value = status()
    const create = { icon: ctx.icons.pull, label: "Create pull request" }
    if (!directory) return { ...create, detail: "Open this in its session" }
    if (!value) return { ...create, detail: "Checking the branch…" }
    if (!value.repo) return { ...create, detail: "This folder isn't a GitHub repository" }
    if (value.pull) {
      const pull = value.pull
      return {
        icon: pull.isDraft ? ctx.icons.draft : ctx.icons.pull,
        label: "Open pull request",
        detail: `#${pull.number} · ${pull.title}`,
        run: () => state.openPull(pull),
      }
    }
    if (!value.branch || value.branch === value.defaultBranch)
      return { ...create, detail: `Switch from ${value.branch ?? "this commit"} to a branch first` }
    return { ...create, detail: `${value.branch} → ${value.defaultBranch ?? "main"}`, run: () => createPull(ctx, directory) }
  })

  return (
    <button class="gha-chat-action" type="button" disabled={!view().run} title={view().detail} onClick={() => view().run?.()}>
      <span class="gha-chat-action-icon">
        <ctx.ui.Icon name={view().icon} size="small" />
      </span>
      <span class="gha-chat-action-label">{view().label}</span>
      <Show when={view().detail}>
        <span class="gha-chat-action-detail gha-ellipsis">{view().detail}</span>
      </Show>
    </button>
  )
}
