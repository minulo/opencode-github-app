import { createSignal, For, Match, Show, Switch } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import { relativeTime } from "../shared/format"
import type { definition } from "./definition"
import { hunkTail, type Entry, type ThreadView } from "./conversation"
import { CommentEditor } from "./diff"
import { Prose } from "./prose"
import { useState } from "./state"

/** What can be done with a review thread. A page that only shows threads passes none. */
export type ThreadActions = {
  /** Answers `false` when the reply was not sent, so the box keeps it. */
  reply: (thread: ThreadView, body: string) => Promise<boolean>
  resolve: (thread: ThreadView, resolved: boolean) => Promise<void>
  /** Hands the thread to the agent of the pull request's session. Left out when the pull request is not open. */
  fix?: (thread: ThreadView) => void
}

const REVIEW_VERB: Record<string, string> = {
  APPROVED: "approved these changes",
  CHANGES_REQUESTED: "requested changes",
  COMMENTED: "reviewed",
  DISMISSED: "left a review that was dismissed",
}

const REVIEW_ICON = { APPROVED: "circle-check", CHANGES_REQUESTED: "circle-x" } as const

const EVENT_ICON = { closed: "circle-x", reopened: "status", review_requested: "eye", renamed: "edit", "cross-referenced": "link" } as const

/** One comment: who wrote it, when, and what, with a way to it on GitHub. */
export function Comment(props: { repo: string; author: string; body: string; time?: string; url?: string; note?: string }) {
  const ctx = usePlugin<typeof definition>()
  return (
    <div class="gha-comment">
      <div class="gha-comment-header">
        <strong>@{props.author}</strong>
        <Show when={props.note}>
          <span class="gha-muted">{props.note}</span>
        </Show>
        <Show when={props.time}>
          <span class="gha-muted">{relativeTime(props.time)}</span>
        </Show>
        <span class="gha-spacer" />
        <Show when={props.url}>
          <ctx.ui.IconButton icon="square-arrow-top-right" label="Open on GitHub" variant="ghost" size="small" onClick={() => ctx.system.openExternal(props.url!)} />
        </Show>
      </div>
      <Show when={props.body.trim()} fallback={<span class="gha-muted">No description.</span>}>
        <Prose text={props.body} repo={props.repo} />
      </Show>
    </div>
  )
}

/** A review thread: the code it is about, its comments, and a way to answer, settle or hand it to the agent. */
export function Thread(props: { repo: string; thread: ThreadView; actions?: ThreadActions }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  // A settled thread starts folded, as on GitHub.
  const [open, setOpen] = createSignal(!props.thread.isResolved)
  const [replying, setReplying] = createSignal(false)
  const [busy, setBusy] = createSignal<"reply" | "resolve">()
  const lines = () => hunkTail(props.thread.diffHunk, 4)
  /** Runs one thing at a time, and puts the reply box away unless the reply was not sent. */
  const run = async (what: "reply" | "resolve", action: () => Promise<boolean | void>) => {
    setBusy(what)
    try {
      const done = (await action()) !== false
      if (done) setReplying(false)
      return done
    } finally {
      setBusy(undefined)
    }
  }
  return (
    <div class={`gha-thread${props.thread.isResolved ? " gha-thread-resolved" : ""}`}>
      <button class="gha-thread-path" aria-expanded={open()} onClick={() => setOpen(!open())}>
        <ui.Icon name={open() ? "chevron-down" : "chevron-right"} size="small" />
        <span class="gha-mono gha-ellipsis">
          {props.thread.path}
          {props.thread.line ? `:${props.thread.line}` : ""}
        </span>
        <Show when={props.thread.isOutdated}>
          <span class="gha-chip">Outdated</span>
        </Show>
        <Show when={props.thread.isResolved}>
          <span class="gha-chip gha-review-approved">Resolved</span>
        </Show>
      </button>
      <Show when={open()}>
        <Show when={lines().length}>
          <div class="gha-hunk gha-mono">
            <For each={lines()}>
              {(line) => (
                <div class={`gha-hunk-line gha-hunk-${line.type}`}>
                  <span class="gha-hunk-mark">{line.type === "add" ? "+" : line.type === "del" ? "−" : " "}</span>
                  {line.text}
                </div>
              )}
            </For>
          </div>
        </Show>
        <For each={props.thread.comments}>
          {(comment) => <Comment repo={props.repo} author={comment.author} body={comment.body} time={comment.createdAt} url={comment.url} />}
        </For>
        <Show when={props.actions}>
          {(actions) => (
            <Show
              when={replying()}
              fallback={
                <div class="gha-thread-actions">
                  <ui.Button size="small" icon="comment" onClick={() => setReplying(true)}>
                    Reply
                  </ui.Button>
                  <ui.Button
                    size="small"
                    variant="ghost"
                    busy={busy() === "resolve"}
                    onClick={() => void run("resolve", () => actions().resolve(props.thread, !props.thread.isResolved))}
                  >
                    {props.thread.isResolved ? "Unresolve conversation" : "Resolve conversation"}
                  </ui.Button>
                  <Show when={!props.thread.isResolved && actions().fix}>
                    <span class="gha-spacer" />
                    <ui.Button size="small" icon={ctx.icons.agent} onClick={() => actions().fix!(props.thread)}>
                      Fix with the agent
                    </ui.Button>
                  </Show>
                </div>
              }
            >
              <CommentEditor
                placeholder="Reply (Markdown)"
                submit="Reply"
                busy={busy() === "reply"}
                draft={`gha.draft.reply:${props.thread.id}`}
                onSubmit={(body) => run("reply", () => actions().reply(props.thread, body))}
                onCancel={() => setReplying(false)}
              />
            </Show>
          )}
        </Show>
      </Show>
    </div>
  )
}

/** The conversation under a description: comments, reviews with their threads, commits and events, oldest first. */
export function Timeline(props: { repo: string; entries: readonly Entry[]; actions?: ThreadActions }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  return (
    <div class="gha-timeline">
      <For each={props.entries}>
        {(entry) => (
          <Switch>
            <Match when={entry.kind === "comment" && entry}>
              {(value) => (
                <Comment
                  repo={props.repo}
                  author={value().item.author}
                  body={value().item.body}
                  time={value().item.createdAt}
                  url={value().item.url}
                  note="commented"
                />
              )}
            </Match>
            <Match when={entry.kind === "review" && entry}>
              {(value) => (
                <div class="gha-timeline-entry">
                  <div class={`gha-event gha-review-${value().item.state.toLowerCase()}`}>
                    <ui.Icon name={REVIEW_ICON[value().item.state as keyof typeof REVIEW_ICON] ?? "review"} size="small" />
                    <span>
                      <strong>@{value().item.author}</strong> {REVIEW_VERB[value().item.state] ?? value().item.state.toLowerCase()}
                    </span>
                    <span class="gha-muted">{relativeTime(value().item.createdAt)}</span>
                    <span class="gha-spacer" />
                    <Show when={value().item.url}>
                      <ui.IconButton
                        icon="square-arrow-top-right"
                        label="Open the review on GitHub"
                        variant="ghost"
                        size="small"
                        onClick={() => ctx.system.openExternal(value().item.url!)}
                      />
                    </Show>
                  </div>
                  <Show when={value().item.body.trim()}>
                    <div class="gha-comment">
                      <Prose text={value().item.body} repo={props.repo} />
                    </div>
                  </Show>
                  <For each={value().threads}>{(thread) => <Thread repo={props.repo} thread={thread} actions={props.actions} />}</For>
                </div>
              )}
            </Match>
            <Match when={entry.kind === "thread" && entry}>{(value) => <Thread repo={props.repo} thread={value().thread} actions={props.actions} />}</Match>
            <Match when={entry.kind === "commits" && entry}>
              {(value) => (
                <div class="gha-commits">
                  <For each={value().commits}>
                    {(commit) => (
                      <button class="gha-commit" title="Open the commit on GitHub" onClick={() => commit.url && ctx.system.openExternal(commit.url)}>
                        <ui.Icon name={ctx.icons.commit} size="small" />
                        <span class="gha-ellipsis">{commit.message}</span>
                        <span class="gha-spacer" />
                        <span class="gha-mono gha-muted">{commit.sha.slice(0, 7)}</span>
                      </button>
                    )}
                  </For>
                </div>
              )}
            </Match>
            <Match when={entry.kind === "event" && entry}>
              {(value) => (
                <div class={`gha-event gha-event-${value().item.event}`}>
                  <ui.Icon
                    name={value().item.event === "merged" ? ctx.icons.merged : (EVENT_ICON[value().item.event as keyof typeof EVENT_ICON] ?? "dash")}
                    size="small"
                  />
                  <span>
                    <strong>@{value().item.actor}</strong> {value().item.text}
                    <Show when={value().item.source}>
                      {(source) => (
                        <>
                          {" "}
                          <button class="gha-link" onClick={() => (source().kind === "pull" ? state.openPull(source()) : state.openIssue(source()))}>
                            {source().title} <span class="gha-muted">{source().repo === props.repo ? "" : source().repo}#{source().number}</span>
                          </button>
                        </>
                      )}
                    </Show>
                  </span>
                  <span class="gha-muted">{relativeTime(value().item.createdAt)}</span>
                </div>
              )}
            </Match>
          </Switch>
        )}
      </For>
    </div>
  )
}

/** Says that the timeline could not be read, so what is on the page is not all of it, and offers to read it again. */
export function Incomplete(props: { what: string; cause: unknown; onRetry: () => void }) {
  const ctx = usePlugin<typeof definition>()
  return (
    <div class="gha-notice" role="status">
      <ctx.ui.Icon name="warning" size="small" />
      <span class="gha-notice-text">
        Some of this {props.what}'s history couldn't be loaded. <span class="gha-muted">{errorMessage(props.cause)}</span>
      </span>
      <ctx.ui.Button variant="ghost" size="small" onClick={props.onRetry}>
        Try again
      </ctx.ui.Button>
    </div>
  )
}

/** Chooses how much of a timeline is on the page: everything, or only what people said. The choice is remembered. */
export function Showing() {
  const state = useState()
  const choice = (talk: boolean, label: string) => (
    <button class={`gha-hub-chip${state.talk() === talk ? " gha-hub-chip-active" : ""}`} role="tab" aria-selected={state.talk() === talk} onClick={() => state.setTalk(talk)}>
      {label}
    </button>
  )
  return (
    <div class="gha-hub-chips gha-showing" role="tablist" aria-label="What the timeline shows">
      {choice(false, "Everything")}
      {choice(true, "Comments and reviews")}
    </div>
  )
}
