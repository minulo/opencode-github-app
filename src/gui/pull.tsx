import { createEffect, createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { createLatest, usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { Check, Conversation, DraftComment, ItemRef, PullAction, PullCommit, PullDetail, ReviewEvent } from "../shared/types"
import { itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS, agentMergeTone, checkGlyph, checkLabel, relativeTime, reviewLabel, reviewStateLabel } from "../shared/format"
import type { definition } from "./definition"
import { agentMergeFor, mergePull, sendPrompt, startSession } from "./actions"
import { pullEntries, checkGroups, talkOnly, type CheckGroup } from "./conversation"
import { CommentEditor, FilesView } from "./diff"
import { Name } from "./name"
import type { PullTab } from "./nav"
import { pullTabId, useState } from "./state"
import { keep, keptList } from "./remember"
import { Comment, Incomplete, Showing, Timeline, type ThreadActions } from "./timeline"
import { itemIcon, itemTone } from "./work"
import { bounce } from "./bounce"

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

/** "wants to merge 3 commits into main from feature", in the tense the pull request's state calls for. */
function summary(pull: PullDetail) {
  const commits = `${pull.commits} commit${pull.commits === 1 ? "" : "s"}`
  return pull.state === "MERGED" ? `merged ${commits} into` : pull.state === "CLOSED" ? `wanted to merge ${commits} into` : `wants to merge ${commits} into`
}

/** The top of a pull request's or issue's page before it has loaded: the title its list row had, when there was one. */
export function Opening(props: { item: ItemRef }) {
  const state = useState()
  return (
    <Show when={state.titleOf(props.item)}>
      {(title) => (
        <header class="gha-pull-header">
          <div class="gha-pull-title">
            <h3>
              {title()} <span class="gha-muted">#{props.item.number}</span>
            </h3>
          </div>
        </header>
      )}
    </Show>
  )
}

/** A line comment as this page wrote it down: read back from storage, so checked before it is trusted. */
function isDraft(entry: unknown): entry is DraftComment {
  if (!entry || typeof entry !== "object") return false
  const { path, line, side, body } = entry as Record<string, unknown>
  return typeof path === "string" && typeof line === "number" && (side === "LEFT" || side === "RIGHT") && typeof body === "string"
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
      size="fit"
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

/** What stands between a pull request and its merge, as GitHub's merge box says it: reviews, checks, and the branch. */
function MergeBox(props: { pull: PullDetail; onTab: (tab: PullTab) => void; act: (action: PullAction) => Promise<void> }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const pull = () => props.pull
  const [busy, setBusy] = createSignal<PullAction>()
  const run = async (action: PullAction) => {
    setBusy(action)
    try {
      await props.act(action)
    } finally {
      setBusy(undefined)
    }
  }
  const failing = () =>
    pull()
      .checkRuns.filter((check) => check.state === "failure")
      .map((check) => check.name)
  const reviewers = () =>
    pull()
      .reviewers.map((reviewer) => `@${reviewer.login} ${reviewStateLabel(reviewer.state)}`)
      .join(" · ")
  const reviewTone = () => (pull().reviewDecision === "APPROVED" ? "success" : pull().reviewDecision === "CHANGES_REQUESTED" ? "failure" : "none")
  const mergeTone = () =>
    pull().mergeStateStatus === "CLEAN" || pull().mergeStateStatus === "HAS_HOOKS" ? "success" : pull().mergeStateStatus === "DIRTY" ? "failure" : "none"
  return (
    <section class="gha-mergebox" aria-label="Merge status">
      <div class="gha-mergebox-row">
        <span class={`gha-item-icon gha-check-${reviewTone()}`}>
          <ui.Icon name={reviewTone() === "success" ? "circle-check" : reviewTone() === "failure" ? "circle-x" : "review"} size="small" />
        </span>
        <div class="gha-row-main">
          <div class="gha-row-title">{reviewLabel(pull().reviewDecision) || (pull().reviewers.length ? "Reviews" : "No reviews yet")}</div>
          <Show when={reviewers()}>
            <div class="gha-row-meta">{reviewers()}</div>
          </Show>
        </div>
      </div>
      <div class="gha-mergebox-row">
        <span class={`gha-item-icon gha-check-${pull().checks}`}>
          <ui.Icon name={checkIcon(pull().checks)} size="small" />
        </span>
        <div class="gha-row-main">
          <button class="gha-row-title gha-link" onClick={() => props.onTab("checks")}>
            {pull().checksSummary.total ? checkLabel(pull().checks, pull().checksSummary) : "No checks"}
          </button>
          <Show when={failing().length}>
            <div class="gha-row-meta">
              Failing: {failing().slice(0, 3).join(", ")}
              {failing().length > 3 ? ` and ${failing().length - 3} more` : ""}
            </div>
          </Show>
        </div>
        <Show when={pull().checksSummary.failed > 0}>
          <ui.Button size="small" icon="circle-x" onClick={() => void sendPrompt(ctx, pull(), "fix-checks", pull().link)}>
            Fix failing checks
          </ui.Button>
        </Show>
      </div>
      <div class="gha-mergebox-row">
        <span class={`gha-item-icon gha-check-${mergeTone()}`}>
          <ui.Icon name={mergeTone() === "success" ? "circle-check" : mergeTone() === "failure" ? "circle-x" : "branch"} size="small" />
        </span>
        <div class="gha-row-main">
          <div class="gha-row-title">{MERGE_STATE[pull().mergeStateStatus] ?? pull().mergeStateStatus.toLowerCase()}</div>
          <Show when={pull().autoMerge}>
            <div class="gha-row-meta">Auto-merge is on: GitHub merges it when everything passes.</div>
          </Show>
        </div>
        <Show when={pull().mergeStateStatus === "BEHIND"}>
          <ui.Button size="small" busy={busy() === "update-branch"} onClick={() => void run("update-branch")}>
            Update branch
          </ui.Button>
        </Show>
      </div>
      <div class="gha-mergebox-actions">
        <Show
          when={!pull().isDraft}
          fallback={
            <ui.Button size="small" variant="contrast" busy={busy() === "ready"} onClick={() => void run("ready")}>
              Ready for review
            </ui.Button>
          }
        >
          {/* The one filled button is the thing to do next, and merging is that only once nothing stands in its way. */}
          <ui.Button size="small" variant={mergeTone() === "success" ? "contrast" : "neutral"} icon={ctx.icons.merged} onClick={() => mergePull(ctx, pull())}>
            Merge…
          </ui.Button>
        </Show>
        <ui.Button size="small" icon={ctx.icons.agent} onClick={() => agentMergeFor(ctx, pull(), pull().link)}>
          Agent Merge
        </ui.Button>
      </div>
    </section>
  )
}

function ConversationView(props: {
  pull: PullDetail
  conversation?: Conversation
  /** Why the timeline could not be read, when it could not. */
  problem?: unknown
  onChanged: () => void
  onTab: (tab: PullTab) => void
  act: (action: PullAction) => Promise<void>
}) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const pull = () => props.pull
  const open = () => pull().state === "OPEN"
  const job = () => state.jobs[itemKey(pull())] ?? pull().agentMerge
  const everything = createMemo(() => pullEntries(pull(), props.conversation))
  const entries = createMemo(() => (state.talk() ? talkOnly(everything()) : everything()))
  const [busy, setBusy] = createSignal<"comment" | "state">()

  const fail = (title: string, cause: unknown) => ctx.toast.show({ variant: "error", title, description: errorMessage(cause) })
  const comment = async (body: string) => {
    setBusy("comment")
    try {
      await state.gh().comment({ repo: pull().repo, number: pull().number, body })
      props.onChanged()
      return true
    } catch (cause) {
      fail("Couldn't comment", cause)
      return false
    } finally {
      setBusy(undefined)
    }
  }
  /** Closes or reopens, after posting what was typed, as GitHub's "Close with comment" does. */
  const toggle = async (body: string) => {
    setBusy("state")
    try {
      if (body) await state.gh().comment({ repo: pull().repo, number: pull().number, body })
      await props.act(open() ? "close" : "reopen")
      return true
    } catch (cause) {
      fail("Couldn't comment", cause)
      return false
    } finally {
      setBusy(undefined)
    }
  }
  const actions: ThreadActions = {
    reply: async (thread, body) => {
      try {
        await state.gh().reply({ repo: pull().repo, number: pull().number, commentId: thread.comments[0].id, body })
        props.onChanged()
        return true
      } catch (cause) {
        fail("Couldn't reply", cause)
        return false
      }
    },
    resolve: async (thread, resolved) => {
      try {
        await state.gh().resolveThread({ threadId: thread.id, resolve: resolved })
        props.onChanged()
      } catch (cause) {
        fail(resolved ? "Couldn't resolve the conversation" : "Couldn't unresolve the conversation", cause)
      }
    },
    get fix() {
      return open() ? (thread: { id: string }) => void sendPrompt(ctx, pull(), "fix-thread", pull().link, thread.id) : undefined
    },
  }

  return (
    <div class="gha-conversation">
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
      <Show when={pull().reviewers.length || pull().labels.length || pull().assignees.length || pull().link}>
        <dl class="gha-facts">
          <Show when={pull().reviewers.length}>
            <dt>Reviewers</dt>
            <dd class="gha-chips">
              <For each={pull().reviewers}>
                {(reviewer) => (
                  <span class={`gha-chip gha-review-${reviewer.state.toLowerCase()}`}>
                    @{reviewer.login} · {reviewStateLabel(reviewer.state)}
                  </span>
                )}
              </For>
            </dd>
          </Show>
          <Show when={pull().assignees.length}>
            <dt>Assignees</dt>
            <dd>{pull().assignees.map((login) => `@${login}`).join(", ")}</dd>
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
      </Show>
      <Comment repo={pull().repo} author={pull().author} body={pull().body} url={pull().url} note="opened this pull request" />
      <Show when={props.problem}>
        <Incomplete what="pull request" cause={props.problem} onRetry={props.onChanged} />
      </Show>
      <Show when={everything().length > 0}>
        <Showing />
      </Show>
      <Timeline repo={pull().repo} entries={entries()} actions={actions} />
      <Show when={open()}>
        <MergeBox pull={pull()} onTab={props.onTab} act={props.act} />
      </Show>
      <CommentEditor
        submit="Comment"
        busy={busy() === "comment"}
        draft={`gha.draft.comment:${itemKey(pull())}`}
        onSubmit={comment}
        aside={
          pull().state === "MERGED"
            ? undefined
            : {
                busy: busy() === "state",
                label: (hasText) => (open() ? (hasText ? "Close with comment" : "Close pull request") : hasText ? "Reopen with comment" : "Reopen pull request"),
                run: toggle,
              }
        }
      />
    </div>
  )
}

function CommitsView(props: { commits: readonly PullCommit[] | undefined; loading: boolean; error?: string }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  return (
    <div class="gha-checks">
      <Show when={props.error}>
        <div class="gha-error">{props.error}</div>
      </Show>
      <Show when={props.commits} fallback={<div class="gha-empty">{props.loading ? "Loading commits…" : ""}</div>}>
        {(commits) => (
          <Show when={commits().length} fallback={<div class="gha-empty">No commits.</div>}>
            <div class="gha-list">
              <For each={commits()}>
                {(commit) => (
                  <div class="gha-row" role="button" tabIndex={0} title="Open the commit on GitHub" onClick={() => ctx.system.openExternal(commit.url)}>
                    <span class="gha-item-icon">
                      <ui.Icon name={ctx.icons.commit} size="small" />
                    </span>
                    <div class="gha-row-main">
                      <Name>{commit.message}</Name>
                      <div class="gha-row-meta">
                        <span class="gha-mono">{commit.sha.slice(0, 7)}</span>
                        <span>· {commit.author}</span>
                        <span>· {relativeTime(commit.date)}</span>
                        <Show when={commit.verified}>
                          <span class="gha-chip gha-review-approved">Verified</span>
                        </Show>
                      </div>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>
        )}
      </Show>
    </div>
  )
}

function ChecksView(props: { pull: PullDetail; act: (action: PullAction) => Promise<void> }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [busy, setBusy] = createSignal(false)
  const groups = createMemo(() => checkGroups(props.pull.checkRuns))
  // A group the reader opened or folded stays as they left it; the others follow what the checks say.
  const [chosen, setChosen] = createSignal<Record<string, boolean>>({})
  const isOpen = (group: CheckGroup) => chosen()[group.id] ?? group.open
  const rerun = async () => {
    setBusy(true)
    try {
      await props.act("rerun-failed")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div class="gha-checks">
      <div class="gha-files-toolbar">
        <span class={`gha-check-${props.pull.checks}`}>
          {checkGlyph(props.pull.checks)} {checkLabel(props.pull.checks, props.pull.checksSummary)}
        </span>
        <span class="gha-spacer" />
        <Show when={props.pull.checksSummary.failed > 0 && props.pull.state === "OPEN"}>
          <ui.Button size="small" variant="ghost" icon="refresh" busy={busy()} onClick={() => void rerun()}>
            Re-run failed
          </ui.Button>
          <ui.Button size="small" icon="circle-x" onClick={() => void sendPrompt(ctx, props.pull, "fix-checks", props.pull.link)}>
            Fix with the agent
          </ui.Button>
        </Show>
      </div>
      <Show when={groups().length} fallback={<div class="gha-empty">No checks reported for the latest commit.</div>}>
        <For each={groups()}>
          {(group) => (
            <section class="gha-section">
              <button class="gha-section-header" aria-expanded={isOpen(group)} onClick={() => setChosen((value) => ({ ...value, [group.id]: !isOpen(group) }))}>
                <ui.Icon name={isOpen(group) ? "chevron-down" : "chevron-right"} size="small" />
                <span class="gha-section-title">{group.label}</span>
                <span class="gha-count">{group.checks.length}</span>
              </button>
              <Show when={isOpen(group)}>
                <div class="gha-list">
                  <For each={group.checks}>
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
            </section>
          )}
        </For>
      </Show>
    </div>
  )
}

/**
 * A pull request's page, laid out as on GitHub: Conversation, Commits, Checks and Files changed.
 *
 * The prop is `item`, not `ref`: Solid's compiler turns a prop named `ref` into a ref-forwarding function, so the
 * value never arrives. `tab` and `onTab` let the panel's history hold the tab; without them the page holds it.
 */
export function PullView(props: { item: ItemRef; session?: MountedSession; tab?: PullTab; onTab?: (tab: PullTab) => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const item = (): ItemRef => ({ repo: props.item.repo, number: props.item.number })
  const key = () => itemKey(props.item)
  const [own, setOwn] = createSignal<PullTab>("conversation")
  const tab = () => props.tab ?? own()
  const setTab = (value: PullTab) => (props.onTab ? props.onTab(value) : setOwn(value))
  const [reload, setReload] = createSignal(0)
  // Line comments waiting for a review are kept with the window, so setting the panel up again does not lose them.
  const drafts = `gha.draft.review:${itemKey(props.item)}`
  const [pending, hold] = createSignal<DraftComment[]>(keptList(drafts, isDraft))
  const setPending = (next: DraftComment[] | ((list: DraftComment[]) => DraftComment[])) => {
    const list = hold(next)
    keep(drafts, list.length ? JSON.stringify(list) : undefined)
  }
  const version = () => `${key()}|${state.versions[key()] ?? 0}|${reload()}`
  const pull = createLatest(version, (_, signal) => state.gh().pull(item(), { signal }))
  // A page you come back to shows what it showed, while it loads again.
  const shown = () => pull.latest ?? (state.pages.get(`pull:${key()}`) as PullDetail | undefined)
  const conversation = createLatest(
    () => (tab() === "conversation" ? version() : undefined),
    (_, signal) => state.gh().conversation({ ...item(), kind: "pull" }, { signal }),
  )
  const commits = createLatest(
    () => (tab() === "commits" ? version() : undefined),
    (_, signal) => state.gh().pullCommits(item(), { signal }),
  )
  const files = createLatest(
    () => (tab() === "files" ? version() : undefined),
    (_, signal) => state.gh().pullFiles(item(), { signal }),
  )

  createEffect(() => {
    const value = pull.latest
    if (!value) return
    state.pages.set(`pull:${key()}`, value)
    state.setTitles(pullTabId(props.item), `#${value.number} ${value.title}`)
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
  const act = async (action: PullAction) => {
    try {
      const { message } = await state.gh().pullAction({ ...item(), action })
      ctx.toast.show({ variant: "success", title: message })
      refresh()
    } catch (cause) {
      ctx.toast.show({ variant: "error", title: "That didn't work", description: errorMessage(cause) })
    }
  }
  const menu = (value: PullDetail) => {
    const open = value.state === "OPEN"
    const feedback = value.threads.some((thread) => !thread.isResolved) || value.reviewDecision === "CHANGES_REQUESTED"
    return [
      ...(open
        ? [
            { label: "Review it with the agent", icon: "review" as const, onSelect: () => startSession(ctx, { ...value, kind: "pull" }, "review") },
            ...(feedback
              ? [{ label: "Address the feedback with the agent", icon: "comment" as const, onSelect: () => void sendPrompt(ctx, value, "address-feedback", value.link) }]
              : []),
            { type: "separator" as const },
            value.isDraft
              ? { label: "Mark as ready for review", icon: "check" as const, onSelect: () => void act("ready") }
              : { label: "Convert to draft", icon: "edit" as const, onSelect: () => void act("draft") },
            { label: "Update the branch from the base", icon: "branch" as const, onSelect: () => void act("update-branch") },
            { label: "Request a review from Copilot", icon: "eye" as const, onSelect: () => void act("copilot-review") },
            { type: "separator" as const },
          ]
        : []),
      { label: "Open on GitHub", icon: "square-arrow-top-right" as const, onSelect: () => ctx.system.openExternal(value.url) },
      { label: "Copy link", icon: "copy" as const, onSelect: () => void ctx.system.copy(value.url) },
      ...(props.onTab
        ? [{ label: "Open in a tab of its own", icon: "open-file" as const, onSelect: () => state.popOut({ page: "pull", ...item() }) }]
        : []),
    ]
  }

  return (
    <div class="gha-view">
      <Show
        when={shown()}
        fallback={
          <>
            <Opening item={props.item} />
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
                  <ui.IconButton icon="refresh" label="Refresh" variant="ghost" size="small" busy={pull.loading} onClick={refresh} />
                </ui.Tooltip>
                <ui.Menu label="More actions" trigger="icon" icon="outline-dots" placement="bottom-end" items={menu(value())} />
              </div>
              <div class="gha-row-meta">
                <span class={`gha-badge gha-tone-${itemTone(value())}`}>
                  {value().state === "OPEN" ? (value().isDraft ? "Draft" : "Open") : value().state === "MERGED" ? "Merged" : "Closed"}
                </span>
                <span>
                  <strong>@{value().author}</strong> {summary(value())} <code class="gha-ref">{value().baseRef}</code> from{" "}
                  <code class="gha-ref">
                    {value().headRepo && value().headRepo !== value().repo ? `${value().headRepo?.split("/")[0]}:` : ""}
                    {value().headRef}
                  </code>
                </span>
                <span>· updated {relativeTime(value().updatedAt)}</span>
                <span>
                  · <span class="gha-add">+{value().additions}</span> <span class="gha-del">−{value().deletions}</span>
                </span>
              </div>
              <div class="gha-actions">
                <Show when={value().state === "OPEN"}>
                  <ui.Button size="small" variant="contrast" icon="review" onClick={() => review(value())}>
                    Review
                  </ui.Button>
                </Show>
                <Show
                  when={value().link?.sessionID}
                  fallback={
                    <Show when={value().state === "OPEN"}>
                      <ui.Button size="small" icon="new-session" onClick={() => startSession(ctx, { ...value(), kind: "pull" })}>
                        New session
                      </ui.Button>
                    </Show>
                  }
                >
                  <ui.Button size="small" icon="sessions-stack" onClick={() => state.openSession(value().link!.sessionID!)}>
                    Go to its session
                  </ui.Button>
                </Show>
              </div>
            </header>
            <nav class="gha-tabs" role="tablist">
              <For
                each={
                  [
                    { id: "conversation", label: "Conversation", badge: value().timeline.length ? String(value().timeline.length) : "" },
                    { id: "commits", label: "Commits", badge: String(value().commits) },
                    {
                      id: "checks",
                      label: "Checks",
                      badge: value().checksSummary.total ? `${checkGlyph(value().checks)} ${value().checksSummary.passed}/${value().checksSummary.total}` : "",
                    },
                    { id: "files", label: "Files changed", badge: String(value().changedFiles) },
                  ] as const
                }
              >
                {(entry) => (
                  <button
                    role="tab"
                    class={`gha-tab ${tab() === entry.id ? "gha-tab-active" : ""} ${entry.id === "checks" ? `gha-check-${value().checks}` : ""}`}
                    aria-selected={tab() === entry.id}
                    onClick={() => setTab(entry.id)}
                  >
                    {entry.label}
                    <Show when={entry.badge}>
                      <span class="gha-count">{entry.badge}</span>
                    </Show>
                  </button>
                )}
              </For>
            </nav>
            <div class="gha-scroll" ref={bounce}>
              <Switch>
                <Match when={tab() === "conversation"}>
                  <ConversationView
                    pull={value()}
                    conversation={conversation.latest}
                    problem={conversation.error}
                    onChanged={refresh}
                    onTab={setTab}
                    act={act}
                  />
                </Match>
                <Match when={tab() === "commits"}>
                  <CommitsView commits={commits.latest?.commits} loading={commits.loading} error={commits.error ? errorMessage(commits.error) : undefined} />
                </Match>
                <Match when={tab() === "checks"}>
                  <ChecksView pull={value()} act={act} />
                </Match>
                <Match when={tab() === "files"}>
                  <FilesView
                    files={files.latest}
                    loading={files.loading}
                    error={files.error ? errorMessage(files.error) : undefined}
                    pending={pending()}
                    onAdd={(comment) => setPending((list) => [...list, comment])}
                    onRemove={(comment) => setPending((list) => list.filter((entry) => entry !== comment))}
                    session={props.session}
                    url={value().url}
                  />
                </Match>
              </Switch>
            </div>
            <Show when={value().state === "OPEN" && (tab() === "files" || pending().length > 0)}>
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
                  {pending().length ? `Review (${pending().length})` : "Review"}
                </ui.Button>
              </footer>
            </Show>
          </>
        )}
      </Show>
    </div>
  )
}
