import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { createLatest, usePlugin } from "@opencode/plugin/gui"
import { errorCode, errorMessage } from "../rpc"
import type { IssueAction, IssueDetail, ItemRef } from "../shared/types"
import { itemKey } from "../shared/types"
import { relativeTime } from "../shared/format"
import type { definition } from "./definition"
import { startSession } from "./actions"
import { issueEntries, talkOnly } from "./conversation"
import { CommentEditor } from "./diff"
import { issueTabId, useState } from "./state"
import { Opening } from "./pull"
import { Comment, Incomplete, Showing, Timeline } from "./timeline"
import { itemIcon, itemTone } from "./work"
import { bounce } from "./bounce"

/**
 * An issue's page, laid out as on GitHub: the description, then everything that happened, then the comment box.
 *
 * `onPull` is what to do when the number turns out to be a pull request: GitHub sends such an address on, and so
 * does the panel. `popOut` adds "Open in a tab of its own" to the menu.
 */
export function IssueView(props: { item: ItemRef; onPull?: (ref: ItemRef) => void; popOut?: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const item = (): ItemRef => ({ repo: props.item.repo, number: props.item.number })
  const key = () => itemKey(props.item)
  const [reload, setReload] = createSignal(0)
  const [busy, setBusy] = createSignal<"comment" | "state">()
  const version = () => `${key()}|${state.versions[key()] ?? 0}|${reload()}`
  const issue = createLatest(version, (_, signal) => state.gh().issue(item(), { signal }))
  const shown = () => issue.latest ?? (state.pages.get(`issue:${key()}`) as IssueDetail | undefined)
  const conversation = createLatest(version, (_, signal) => state.gh().conversation({ ...item(), kind: "issue" }, { signal }))
  const everything = createMemo(() => issueEntries(shown() ?? { timeline: [] }, conversation.latest))
  const entries = createMemo(() => (state.talk() ? talkOnly(everything()) : everything()))

  createEffect(() => {
    const value = issue.latest
    if (!value) return
    state.pages.set(`issue:${key()}`, value)
    state.setTitles(issueTabId(props.item), `#${value.number} ${value.title}`)
  })
  // A reference such as #12 doesn't say whether it is an issue or a pull request, so its link is the issue's.
  createEffect(() => {
    if (issue.error && errorCode(issue.error) === "not_found") props.onPull?.(item())
  })

  const refresh = () => setReload((value) => value + 1)
  const fail = (title: string, cause: unknown) => ctx.toast.show({ variant: "error", title, description: errorMessage(cause) })
  const act = async (action: IssueAction) => {
    try {
      const { message } = await state.gh().issueAction({ ...item(), action })
      ctx.toast.show({ variant: "success", title: message })
      refresh()
    } catch (cause) {
      fail("That didn't work", cause)
    }
  }
  const comment = async (body: string) => {
    setBusy("comment")
    try {
      await state.gh().comment({ ...item(), body })
      refresh()
      return true
    } catch (cause) {
      fail("Couldn't comment", cause)
      return false
    } finally {
      setBusy(undefined)
    }
  }
  /** Closes or reopens, after posting what was typed, as GitHub's "Close with comment" does. */
  const toggle = async (value: IssueDetail, body: string) => {
    setBusy("state")
    try {
      if (body) await state.gh().comment({ ...item(), body })
      await act(value.state === "OPEN" ? "close" : "reopen")
      return true
    } catch (cause) {
      fail("Couldn't comment", cause)
      return false
    } finally {
      setBusy(undefined)
    }
  }
  const menu = (value: IssueDetail) => [
    ...(value.state === "OPEN"
      ? [
          { label: "Assign it to me", icon: "check" as const, onSelect: () => void act("assign-me") },
          { label: "Assign it to Copilot", icon: ctx.icons.agent, onSelect: () => void act("assign-copilot") },
          { type: "separator" as const },
        ]
      : []),
    { label: "Open on GitHub", icon: "square-arrow-top-right" as const, onSelect: () => ctx.system.openExternal(value.url) },
    { label: "Copy link", icon: "copy" as const, onSelect: () => void ctx.system.copy(value.url) },
    ...(props.popOut ? [{ label: "Open in a tab of its own", icon: "open-file" as const, onSelect: props.popOut }] : []),
  ]

  return (
    <div class="gha-view">
      <Show
        when={shown()}
        fallback={
          <>
            <Opening item={props.item} />
            <div class="gha-empty gha-center">
              <Show when={issue.error && !(props.onPull && errorCode(issue.error) === "not_found")} fallback={<ui.Loader size="large" />}>
                <div class="gha-error">
                  <strong>Couldn't load {key()}.</strong>
                  <span>{errorMessage(issue.error)}</span>
                  <ui.Button size="small" onClick={refresh}>
                    Try again
                  </ui.Button>
                </div>
              </Show>
            </div>
          </>
        }
      >
        {(value) => (
          <>
            <header class="gha-pull-header">
              <div class="gha-pull-title">
                <span class={`gha-item-icon gha-tone-${itemTone(value())}`}>
                  <ui.Icon name={itemIcon(ctx, value())} />
                </span>
                <h3>
                  {value().title} <span class="gha-muted">#{value().number}</span>
                </h3>
                <span class="gha-spacer" />
                <ui.Tooltip value="Refresh">
                  <ui.IconButton icon="refresh" label="Refresh" variant="ghost" size="small" busy={issue.loading} onClick={refresh} />
                </ui.Tooltip>
                <ui.Menu label="More actions" trigger="icon" icon="outline-dots" placement="bottom-end" items={menu(value())} />
              </div>
              <div class="gha-row-meta">
                <span class={`gha-badge gha-tone-${itemTone(value())}`}>{value().state === "OPEN" ? "Open" : "Closed"}</span>
                <span>
                  <strong>@{value().author}</strong> opened this issue
                </span>
                <span>· updated {relativeTime(value().updatedAt)}</span>
                <For each={value().labels}>
                  {(label) => (
                    <span class="gha-label" style={{ "--gha-label": `#${label.color}` }}>
                      {label.name}
                    </span>
                  )}
                </For>
              </div>
              <div class="gha-actions">
                <Show
                  when={value().link?.sessionID}
                  fallback={
                    <ui.Button size="small" variant="contrast" icon="new-session" onClick={() => startSession(ctx, { ...value(), kind: "issue" })}>
                      New session
                    </ui.Button>
                  }
                >
                  <ui.Button size="small" icon="sessions-stack" onClick={() => state.openSession(value().link!.sessionID!)}>
                    Go to its session
                  </ui.Button>
                </Show>
              </div>
            </header>
            <div class="gha-scroll" ref={bounce}>
              <div class="gha-conversation">
                <Show when={value().assignees.length}>
                  <dl class="gha-facts">
                    <dt>Assignees</dt>
                    <dd>{value().assignees.map((login) => `@${login}`).join(", ")}</dd>
                  </dl>
                </Show>
                <Comment repo={value().repo} author={value().author} body={value().body} url={value().url} note="opened this issue" />
                <Show when={conversation.error}>
                  <Incomplete what="issue" cause={conversation.error} onRetry={refresh} />
                </Show>
                <Show when={everything().length > 0}>
                  <Showing />
                </Show>
                <Timeline repo={value().repo} entries={entries()} />
                <CommentEditor
                  submit="Comment"
                  busy={busy() === "comment"}
                  draft={`gha.draft.comment:${key()}`}
                  onSubmit={comment}
                  aside={{
                    busy: busy() === "state",
                    label: (hasText) =>
                      value().state === "OPEN" ? (hasText ? "Close with comment" : "Close issue") : hasText ? "Reopen with comment" : "Reopen issue",
                    run: (body) => toggle(value(), body),
                  }}
                />
              </div>
            </div>
          </>
        )}
      </Show>
    </div>
  )
}
