import { createEffect, createSignal, For, Show } from "solid-js"
import { createLatest, usePlugin } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { ItemRef } from "../shared/types"
import { itemKey } from "../shared/types"
import { relativeTime } from "../shared/format"
import type { definition } from "./definition"
import { startSession } from "./actions"
import { CommentCard, CommentEditor } from "./diff"
import { issueTabId, useState } from "./state"
import { itemIcon, itemTone } from "./work"

export function IssueView(props: { item: ItemRef }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const key = () => itemKey(props.item)
  const [reload, setReload] = createSignal(0)
  const [busy, setBusy] = createSignal(false)
  const issue = createLatest(
    () => `${key()}|${state.versions[key()] ?? 0}|${reload()}`,
    (_, signal) => state.gh().issue(props.item, { signal }),
  )
  createEffect(() => {
    const value = issue.latest
    if (value) state.setTitles(issueTabId(props.item), `#${value.number} ${value.title}`)
  })
  const comment = async (body: string) => {
    setBusy(true)
    try {
      await state.gh().comment({ ...props.item, body })
      setReload((value) => value + 1)
    } catch (cause) {
      ctx.toast.show({ variant: "error", title: "Couldn't comment", description: errorMessage(cause) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="gha-view">
      <Show
        when={issue.latest}
        fallback={
          <div class="gha-empty gha-center">
            <Show when={issue.error} fallback={<ui.Loader size="large" />}>
              <div class="gha-error">
                <strong>Couldn't load {key()}.</strong>
                <span>{errorMessage(issue.error)}</span>
              </div>
            </Show>
          </div>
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
              </div>
              <div class="gha-row-meta">
                <span class={`gha-badge gha-tone-${itemTone(value())}`}>{value().state === "OPEN" ? "Open" : "Closed"}</span>
                <span>{value().repo}</span>
                <span>· @{value().author}</span>
                <span>· updated {relativeTime(value().updatedAt)}</span>
                <For each={value().labels}>
                  {(label) => (
                    <span class="gha-label" style={{ "--gha-label": `#${label.color}` }}>
                      {label.name}
                    </span>
                  )}
                </For>
              </div>
            </header>
            <div class="gha-scroll">
              <div class="gha-overview">
                <div class="gha-actions">
                  <Show
                    when={value().link?.sessionID}
                    fallback={
                      <ui.Button size="small" variant="contrast" icon="new-session" onClick={() => startSession(ctx, { ...value(), kind: "issue" })}>
                        Work on it in a new session
                      </ui.Button>
                    }
                  >
                    <ui.Button size="small" icon="sessions-stack" onClick={() => state.openSession(value().link!.sessionID!)}>
                      Go to its session
                    </ui.Button>
                  </Show>
                  <ui.Button size="small" variant="ghost" icon="square-arrow-top-right" onClick={() => ctx.system.openExternal(value().url)}>
                    GitHub
                  </ui.Button>
                </div>
                <Show when={value().assignees.length}>
                  <div class="gha-muted">Assigned to {value().assignees.map((login) => `@${login}`).join(", ")}</div>
                </Show>
                <div class="gha-markdown gha-body">
                  <Show when={value().body.trim()} fallback={<span class="gha-muted">No description.</span>}>
                    <ui.Markdown text={value().body} />
                  </Show>
                </div>
                <div class="gha-conversation">
                  <For each={value().timeline}>
                    {(entry) => <CommentCard author={entry.author} body={entry.body} time={entry.createdAt} url={entry.url} />}
                  </For>
                  <CommentEditor submit="Comment" busy={busy()} onSubmit={(body) => void comment(body)} />
                </div>
              </div>
            </div>
          </>
        )}
      </Show>
    </div>
  )
}
