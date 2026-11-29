import { createEffect, createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { createLatest, usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { Check, DraftComment, ItemRef, PullDetail, ReviewEvent } from "../shared/types"
import { itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS, agentMergeTone, checkGlyph, checkLabel, relativeTime, reviewLabel, reviewStateLabel } from "../shared/format"
import type { definition } from "./definition"
import { agentMergeFor, mergePull, sendPrompt, startSession } from "./actions"
import { CommentCard, CommentEditor, FilesView } from "./diff"
import { pullTabId, useState } from "./state"
import { itemIcon, itemTone } from "./work"

type Tab = "overview" | "files" | "checks" | "conversation"

const CHECK_ORDER: Record<Check["state"], number> = { failure: 0, pending: 1, success: 2, neutral: 3, none: 4 }

const MERGE_STATE: Record<string, string> = {
  CLEAN: "Ready to merge",
  HAS_HOOKS: "Ready to merge (with hooks)",
  UNSTABLE: "Mergeable, but some checks aren't passing",
  BLOCKED: "Blocked by required reviews or checks",
  BEHIND: "Out of date with the base branch",
  DIRTY: "Merge conflicts",
  DRAFT: "Draft: not ready to merge",
  UNKNOWN: "Checking mergeability…",
}

function checkIcon(state: Check["state"]) {
  switch (state) {
    case "success":
      return "circle-check" as const
    case "failure":
      return "circle-x" as const
    case "pending":
      return "status" as const
    default:
      return "dash" as const
  }
}

function duration(check: Check) {
  if (!check.startedAt || !check.completedAt) return ""
  const seconds = Math.round((Date.parse(check.completedAt) - Date.parse(check.startedAt)) / 1000)
  if (!Number.isFinite(seconds) || seconds < 0) return ""
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

function ReviewDialog(props: { pull: PullDetail; pending: DraftComment[]; viewer?: string; onDone: () => void; close: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const own = () => props.viewer === props.pull.author
  const [event, setEvent] = createSignal<ReviewEvent>("COMMENT")
  const [body, setBody] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const submit = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const result = await state.gh().review({
        repo: props.pull.repo,
        number: props.pull.number,
        event: event(),
        body: body(),
        comments: props.pending,
      })
      props.onDone()
      props.close()
      ctx.toast.show({
        variant: "success",
        title: event() === "APPROVE" ? "Approved" : event() === "REQUEST_CHANGES" ? "Requested changes" : "Review submitted",
        actions: [{ label: "Open on GitHub", run: () => ctx.system.openExternal(result.url) }],
      })
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <ui.Dialog
      title={`Review #${props.pull.number}`}
      description={props.pending.length ? `${props.pending.length} pending line comments will be included.` : props.pull.title}
      size="normal"
      footer={
        <div class="gha-dialog-footer">
          <ui.Button variant="ghost" onClick={props.close}>
            Cancel
          </ui.Button>
          <ui.Button
            variant="contrast"
            icon="review"
            busy={busy()}
            disabled={event() !== "APPROVE" && !body().trim() && !props.pending.length}
            onClick={() => void submit()}
          >
            Submit review
          </ui.Button>
        </div>
      }
    >
      <div class="gha-form">
        <textarea
          class="gha-textarea"
          placeholder="Leave a summary (Markdown)"
          value={body()}
          onInput={(input) => setBody(input.currentTarget.value)}
        />
        <div class="gha-radio-group" role="radiogroup">
          <For
            each={
              [
                { value: "COMMENT", label: "Comment", hint: "General feedback without explicit approval." },
                { value: "APPROVE", label: "Approve", hint: "Approve merging these changes." },
                { value: "REQUEST_CHANGES", label: "Request changes", hint: "Feedback that must be addressed before merging." },
              ] as const
            }
          >
            {(option) => (
              <label class={`gha-radio ${own() && option.value !== "COMMENT" ? "gha-disabled" : ""}`}>
                <input
                  type="radio"
                  name="gha-review-event"
                  checked={event() === option.value}
                  disabled={own() && option.value !== "COMMENT"}
                  onChange={() => setEvent(option.value)}
                />
                <span>
                  <strong>{option.label}</strong>
                  <span class="gha-muted">{option.hint}</span>
                </span>
              </label>
            )}
          </For>
        </div>
        <Show when={own()}>
          <span class="gha-muted">GitHub doesn't let you approve or request changes on your own pull request.</span>
        </Show>
        <Show when={error()}>
          <div class="gha-status gha-status-error">{error()}</div>
        </Show>
      </div>
    </ui.Dialog>
  )
}

function Overview(props: { pull: PullDetail; session?: MountedSession }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const pull = () => props.pull
  const open = () => pull().state === "OPEN"
  const job = () => state.jobs[itemKey(pull())] ?? pull().agentMerge
  const unresolved = () => pull().threads.filter((thread) => !thread.isResolved).length
  return (
    <div class="gha-overview">
      <div class="gha-actions">
        <Show
          when={pull().link?.sessionID}
          fallback={
            <Show when={open()}>
              <ui.Button size="small" icon="new-session" onClick={() => startSession(ctx, { ...pull(), kind: "pull" })}>
                Start session
              </ui.Button>
            </Show>
          }
        >
          <ui.Button size="small" icon="sessions-stack" onClick={() => state.openSession(pull().link!.sessionID!)}>
            Go to its session
          </ui.Button>
        </Show>
        <Show when={open()}>
          <ui.Button size="small" icon="review" onClick={() => startSession(ctx, { ...pull(), kind: "pull" }, "review")}>
            Review with agent
          </ui.Button>
          <Show when={pull().checksSummary.failed > 0}>
            <ui.Button size="small" icon="circle-x" onClick={() => void sendPrompt(ctx, pull(), "fix-checks", pull().link)}>
              Fix failing checks
            </ui.Button>
          </Show>
          <Show when={unresolved() > 0 || pull().reviewDecision === "CHANGES_REQUESTED"}>
            <ui.Button size="small" icon="comment" onClick={() => void sendPrompt(ctx, pull(), "address-feedback", pull().link)}>
              Address feedback
            </ui.Button>
          </Show>
          <ui.Button size="small" icon={ctx.icons.agent} onClick={() => agentMergeFor(ctx, pull(), pull().link)}>
            {job() ? "Agent Merge…" : "Agent Merge"}
          </ui.Button>
          <ui.Button size="small" icon={ctx.icons.merged} onClick={() => mergePull(ctx, pull())}>
            Merge…
          </ui.Button>
        </Show>
        <ui.Button size="small" variant="ghost" icon="square-arrow-top-right" onClick={() => ctx.system.openExternal(pull().url)}>
          GitHub
        </ui.Button>
      </div>
      <Show when={job()}>
        {(value) => (
          <div class={`gha-callout gha-agent-${agentMergeTone(value()) ?? "muted"}`}>
            <div class="gha-callout-title">
              <ui.Icon name={value().status === "fixing" || value().status === "merging" ? ctx.icons.working : ctx.icons.agent} size="small" />
              <strong>Agent Merge · {AGENT_MERGE_LABELS[value().status]}</strong>
              <span class="gha-spacer" />
              <span class="gha-muted">updated {relativeTime(value().updatedAt)}</span>
            </div>
            <span>{value().detail}</span>
            <span class="gha-muted">
              {value().attempts}/{value().maxAttempts} agent attempts ·{" "}
              {[value().fixChecks && "fixes checks", value().addressFeedback && "addresses feedback", value().merge && `merges (${value().method})`]
                .filter(Boolean)
                .join(", ")}
            </span>
          </div>
        )}
      </Show>
      <dl class="gha-facts">
        <dt>Author</dt>
        <dd>@{pull().author}</dd>
        <dt>Branch</dt>
        <dd class="gha-mono">
          {pull().headRepo && pull().headRepo !== pull().repo ? `${pull().headRepo?.split("/")[0]}:` : ""}
          {pull().headRef} → {pull().baseRef}
        </dd>
        <dt>Checks</dt>
        <dd class={`gha-check-${pull().checks}`}>
          {checkGlyph(pull().checks)} {checkLabel(pull().checks, pull().checksSummary)}
        </dd>
        <dt>Reviews</dt>
        <dd>
          <Show when={pull().reviewers.length} fallback={<span class="gha-muted">No reviewers</span>}>
            <div class="gha-chips">
              <For each={pull().reviewers}>
                {(reviewer) => (
                  <span class={`gha-chip gha-review-${reviewer.state.toLowerCase()}`}>
                    @{reviewer.login} · {reviewStateLabel(reviewer.state)}
                  </span>
                )}
              </For>
            </div>
          </Show>
          <Show when={reviewLabel(pull().reviewDecision)}>
            <div class={`gha-review-${pull().reviewDecision?.toLowerCase()}`}>{reviewLabel(pull().reviewDecision)}</div>
          </Show>
        </dd>
        <Show when={open()}>
          <dt>Merge</dt>
          <dd>{MERGE_STATE[pull().mergeStateStatus] ?? pull().mergeStateStatus.toLowerCase()}</dd>
        </Show>
        <Show when={pull().labels.length}>
          <dt>Labels</dt>
          <dd class="gha-chips">
            <For each={pull().labels}>
              {(label) => (
                <span class="gha-label" style={{ "--gha-label": `#${label.color}` }}>
                  {label.name}
                </span>
              )}
            </For>
          </dd>
        </Show>
        <Show when={pull().link}>
          <dt>Worktree</dt>
          <dd class="gha-mono gha-ellipsis" title={pull().link!.directory}>
            {pull().link!.branch}
          </dd>
        </Show>
      </dl>
      <div class="gha-markdown gha-body">
        <Show when={pull().body.trim()} fallback={<span class="gha-muted">No description.</span>}>
          <ui.Markdown text={pull().body} />
        </Show>
      </div>
    </div>
  )
}

function ChecksView(props: { pull: PullDetail }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const checks = createMemo(() => [...props.pull.checkRuns].sort((a, b) => CHECK_ORDER[a.state] - CHECK_ORDER[b.state]))
  return (
    <div class="gha-checks">
      <div class="gha-files-toolbar">
        <span class={`gha-check-${props.pull.checks}`}>
          {checkGlyph(props.pull.checks)} {checkLabel(props.pull.checks, props.pull.checksSummary)}
        </span>
        <span class="gha-spacer" />
        <Show when={props.pull.checksSummary.failed > 0 && props.pull.state === "OPEN"}>
          <ui.Button size="small" icon="circle-x" onClick={() => void sendPrompt(ctx, props.pull, "fix-checks", props.pull.link)}>
            Fix with the agent
          </ui.Button>
        </Show>
      </div>
      <Show when={checks().length} fallback={<div class="gha-empty">No checks reported for the latest commit.</div>}>
        <div class="gha-list">
          <For each={checks()}>
            {(check) => (
              <div class="gha-row gha-row-static">
                <span class={`gha-item-icon gha-check-${check.state}`}>
                  <ui.Icon name={checkIcon(check.state)} size="small" />
                </span>
                <div class="gha-row-main">
                  <div class="gha-row-title">{check.name}</div>
                  <div class="gha-row-meta">
                    <Show when={check.workflow}>
                      <span>{check.workflow}</span>
                    </Show>
                    <span>{check.conclusion ?? check.status.replace("_", " ")}</span>
                    <Show when={duration(check)}>
                      <span>· {duration(check)}</span>
                    </Show>
                  </div>
                </div>
                <Show when={check.url}>
                  <div class="gha-row-actions gha-row-actions-visible">
                    <ui.IconButton icon="square-arrow-top-right" label="Open details" variant="ghost" size="small" onClick={() => ctx.system.openExternal(check.url!)} />
                  </div>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

function ConversationView(props: { pull: PullDetail; onChanged: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const [busy, setBusy] = createSignal(false)
  const threads = () => props.pull.threads.filter((thread) => !thread.isResolved)
  const comment = async (body: string) => {
    setBusy(true)
    try {
      await state.gh().comment({ repo: props.pull.repo, number: props.pull.number, body })
      props.onChanged()
    } catch (cause) {
      ctx.toast.show({ variant: "error", title: "Couldn't comment", description: errorMessage(cause) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div class="gha-conversation">
      <Show when={threads().length}>
        <h4 class="gha-subheading">Unresolved review threads · {threads().length}</h4>
        <For each={threads()}>
          {(thread) => (
            <div class="gha-thread">
              <div class="gha-thread-path gha-mono">
                {thread.path}
                {thread.line ? `:${thread.line}` : ""}
                <Show when={thread.isOutdated}>
                  <span class="gha-chip">Outdated</span>
                </Show>
              </div>
              <For each={thread.comments}>
                {(item) => <CommentCard author={item.author} body={item.body} time={item.createdAt} url={item.url} />}
              </For>
            </div>
          )}
        </For>
        <h4 class="gha-subheading">Conversation</h4>
      </Show>
      <Show when={props.pull.timeline.length} fallback={<div class="gha-empty">No comments yet.</div>}>
        <For each={props.pull.timeline}>
          {(entry) => (
            <div class="gha-timeline-entry">
              <Show when={entry.type === "review" && entry.state}>
                <div class={`gha-timeline-state gha-review-${entry.state!.toLowerCase()}`}>
                  @{entry.author} {reviewStateLabel(entry.state!)}
                </div>
              </Show>
              <Show when={entry.body.trim()}>
                <CommentCard author={entry.author} body={entry.body} time={entry.createdAt} url={entry.url} />
              </Show>
            </div>
          )}
        </For>
      </Show>
      <CommentEditor submit="Comment" busy={busy()} onSubmit={(body) => void comment(body)} />
    </div>
  )
}

// The prop is `item`, not `ref`: Solid's compiler turns a prop named `ref` into a ref-forwarding function, so the value never arrives.
export function PullView(props: { item: ItemRef; session?: MountedSession }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const key = () => itemKey(props.item)
  const [tab, setTab] = createSignal<Tab>("overview")
  const [reload, setReload] = createSignal(0)
  const [pending, setPending] = createSignal<DraftComment[]>([])
  const version = () => `${key()}|${state.versions[key()] ?? 0}|${reload()}`
  const pull = createLatest(version, (_, signal) => state.gh().pull(props.item, { signal }))
  const files = createLatest(
    () => (tab() === "files" ? version() : undefined),
    (_, signal) => state.gh().pullFiles(props.item, { signal }),
  )

  createEffect(() => {
    const value = pull.latest
    if (value) state.setTitles(pullTabId(props.item), `#${value.number} ${value.title}`)
  })

  const refresh = () => setReload((value) => value + 1)
  const review = (value: PullDetail) =>
    ctx.dialogs.open((dialog) => (
      <ReviewDialog
        pull={value}
        pending={pending()}
        viewer={state.inbox()?.viewer}
        close={dialog.close}
        onDone={() => {
          setPending([])
          refresh()
        }}
      />
    ))

  return (
    <div class="gha-view">
      <Show
        when={pull.latest}
        fallback={
          <div class="gha-empty gha-center">
            <Show when={pull.error} fallback={<ui.Loader size="large" />}>
              <div class="gha-error">
                <strong>Couldn't load {key()}.</strong>
                <span>{errorMessage(pull.error)}</span>
                <ui.Button size="small" onClick={refresh}>
                  Try again
                </ui.Button>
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
                <span class="gha-spacer" />
                <ui.Tooltip value="Refresh">
                  <ui.IconButton icon="refresh" label="Refresh" variant="ghost" size="small" busy={pull.loading} onClick={refresh} />
                </ui.Tooltip>
              </div>
              <div class="gha-row-meta">
                <span class={`gha-badge gha-tone-${itemTone(value())}`}>
                  {value().state === "OPEN" ? (value().isDraft ? "Draft" : "Open") : value().state === "MERGED" ? "Merged" : "Closed"}
                </span>
                <span>{value().repo}</span>
                <span>· @{value().author}</span>
                <span>· updated {relativeTime(value().updatedAt)}</span>
                <span>
                  · <span class="gha-add">+{value().additions}</span> <span class="gha-del">−{value().deletions}</span>
                </span>
              </div>
            </header>
            <nav class="gha-tabs" role="tablist">
              <For
                each={
                  [
                    { id: "overview", label: "Overview", badge: "" },
                    { id: "files", label: "Files", badge: String(value().changedFiles) },
                    {
                      id: "checks",
                      label: "Checks",
                      badge: value().checksSummary.total ? `${checkGlyph(value().checks)} ${value().checksSummary.passed}/${value().checksSummary.total}` : "",
                    },
                    { id: "conversation", label: "Conversation", badge: String(value().timeline.length) },
                  ] as const
                }
              >
                {(item) => (
                  <button
                    role="tab"
                    class={`gha-tab ${tab() === item.id ? "gha-tab-active" : ""} ${item.id === "checks" ? `gha-check-${value().checks}` : ""}`}
                    aria-selected={tab() === item.id}
                    onClick={() => setTab(item.id)}
                  >
                    {item.label}
                    <Show when={item.badge}>
                      <span class="gha-count">{item.badge}</span>
                    </Show>
                  </button>
                )}
              </For>
            </nav>
            <div class="gha-scroll">
              <Switch>
                <Match when={tab() === "overview"}>
                  <Overview pull={value()} session={props.session} />
                </Match>
                <Match when={tab() === "files"}>
                  <FilesView
                    files={files.latest}
                    loading={files.loading}
                    error={files.error ? errorMessage(files.error) : undefined}
                    pending={pending()}
                    onAdd={(comment) => setPending((list) => [...list, comment])}
                    onRemove={(comment) => setPending((list) => list.filter((item) => item !== comment))}
                    session={props.session}
                    url={value().url}
                  />
                </Match>
                <Match when={tab() === "checks"}>
                  <ChecksView pull={value()} />
                </Match>
                <Match when={tab() === "conversation"}>
                  <ConversationView pull={value()} onChanged={refresh} />
                </Match>
              </Switch>
            </div>
            <Show when={value().state === "OPEN"}>
              <footer class="gha-review-bar">
                <Show when={pending().length} fallback={<span class="gha-muted">Hover a diff line and click + to comment.</span>}>
                  <span>
                    {pending().length} pending comment{pending().length === 1 ? "" : "s"}
                  </span>
                  <ui.Button variant="ghost" size="small" onClick={() => setPending([])}>
                    Discard
                  </ui.Button>
                </Show>
                <span class="gha-spacer" />
                <ui.Button variant="contrast" size="small" icon="review" onClick={() => review(value())}>
                  Review
                </ui.Button>
              </footer>
            </Show>
          </>
        )}
      </Show>
    </div>
  )
}
