/** @jsxImportSource @opentui/solid */
import { createMemo, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import type { ScrollBoxRenderable } from "@opentui/core"
import { usePlugin } from "@opencode/plugin/tui"
import { errorMessage } from "../rpc"
import type { Check, ItemRef, PullDetail, PullFiles, ReviewEvent } from "../shared/types"
import { itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS, checkGlyph, checkLabel, parsePatch, relativeTime, reviewLabel, reviewStateLabel } from "../shared/format"
import { agentMergeFlow, currentSession, fail, gh, goToSession, mergeFlow, openUrl, sendPrompt, startSession } from "./api"

type Tab = "overview" | "files" | "checks" | "conversation"
const TABS: Tab[] = ["overview", "files", "checks", "conversation"]
const ORDER: Record<Check["state"], number> = { failure: 0, pending: 1, success: 2, neutral: 3, none: 4 }

export function usePull(ref: () => ItemRef) {
  const context = usePlugin()
  const [pull, setPull] = createSignal<PullDetail>()
  const [error, setError] = createSignal<string>()
  const load = async () => {
    try {
      setPull(await gh(context).pull(ref()))
      setError(undefined)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }
  onMount(() => void load())
  const offChanged = gh(context).events.on("changed", (event) => {
    if (event.data.repo === ref().repo && event.data.number === ref().number) void load()
  })
  const offJobs = gh(context).events.on("agentMerge", (event) => {
    if (itemKey(event.data.job) === itemKey(ref())) void load()
  })
  onCleanup(() => {
    offChanged()
    offJobs()
  })
  return { pull, error, load }
}

function useColors() {
  const theme = usePlugin().theme
  const check = (state: Check["state"]) =>
    state === "failure"
      ? theme.text.feedback.error.base
      : state === "pending"
        ? theme.text.feedback.warning.base
        : state === "success"
          ? theme.text.feedback.success.base
          : theme.text.muted
  const review = (state: string | null | undefined) =>
    state === "APPROVED"
      ? theme.text.feedback.success.base
      : state === "CHANGES_REQUESTED"
        ? theme.text.feedback.error.base
        : theme.text.muted
  return { theme, check, review }
}

export function PullSummary(props: { pull: PullDetail; compact?: boolean }) {
  const { theme, check, review } = useColors()
  const pull = () => props.pull
  return (
    <box flexDirection="column">
      <text fg={theme.text.base} wrapMode="word">
        <b>{pull().title}</b> <span style={{ fg: theme.text.muted }}>#{pull().number}</span>
      </text>
      <text fg={theme.text.muted} wrapMode="word">
        {pull().state === "OPEN" ? (pull().isDraft ? "Draft" : "Open") : pull().state === "MERGED" ? "Merged" : "Closed"} · @{pull().author} ·{" "}
        {pull().headRef} → {pull().baseRef} · +{pull().additions} −{pull().deletions}
      </text>
      <text fg={check(pull().checks)}>
        {checkGlyph(pull().checks)} {checkLabel(pull().checks, pull().checksSummary)}
      </text>
      <Show when={reviewLabel(pull().reviewDecision)}>
        <text fg={review(pull().reviewDecision)}>{reviewLabel(pull().reviewDecision)}</text>
      </Show>
      <Show when={pull().state === "OPEN"}>
        <text fg={theme.text.muted}>Merge: {pull().mergeStateStatus.toLowerCase()}</text>
      </Show>
      <Show when={pull().agentMerge}>
        {(job) => (
          <text fg={theme.text.feedback.info.base} wrapMode="word">
            Agent Merge · {AGENT_MERGE_LABELS[job().status]}: {job().detail}
          </text>
        )}
      </Show>
      <Show when={!props.compact && pull().reviewers.length}>
        <text fg={theme.text.muted} wrapMode="word">
          Reviewers: {pull().reviewers.map((reviewer) => `@${reviewer.login} (${reviewStateLabel(reviewer.state)})`).join(", ")}
        </text>
      </Show>
    </box>
  )
}

function Overview(props: { pull: PullDetail }) {
  const { theme } = useColors()
  return (
    <box flexDirection="column" gap={1}>
      <Show when={props.pull.labels.length}>
        <text fg={theme.text.muted}>Labels: {props.pull.labels.map((label) => label.name).join(", ")}</text>
      </Show>
      <text fg={theme.text.base} wrapMode="word">
        {props.pull.body.replace(/\r\n?/g, "\n").trim() || "No description."}
      </text>
    </box>
  )
}

function Files(props: { files?: PullFiles; selected: number }) {
  const { theme } = useColors()
  const file = () => props.files?.files[props.selected]
  const lines = createMemo(() => parsePatch(file()?.patch))
  const comments = () => (props.files?.comments ?? []).filter((comment) => comment.path === file()?.path)
  const at = (side: "LEFT" | "RIGHT", line?: number) =>
    line === undefined ? [] : comments().filter((comment) => comment.side === side && comment.line === line)
  return (
    <Show when={props.files} fallback={<text fg={theme.text.faint}>Loading changes…</text>}>
      {(value) => (
        <box flexDirection="column">
          <For each={value().files}>
            {(item, index) => (
              <text fg={index() === props.selected ? theme.text.base : theme.text.muted} wrapMode="none" truncate>
                {index() === props.selected ? "▸ " : "  "}
                {item.path} <span style={{ fg: theme.text.feedback.success.base }}>+{item.additions}</span>{" "}
                <span style={{ fg: theme.text.feedback.error.base }}>−{item.deletions}</span>
                {value().comments.some((comment) => comment.path === item.path) ? " 💬" : ""}
              </text>
            )}
          </For>
          <Show when={file()}>
            <box flexDirection="column" marginTop={1} border borderColor={theme.border.base} paddingX={1}>
              <text fg={theme.text.base}>
                <b>{file()!.path}</b>
              </text>
              <Show when={lines().length} fallback={<text fg={theme.text.faint}>No diff to show (binary or too large).</text>}>
                <For each={lines()}>
                  {(line) => (
                    <box flexDirection="column">
                      <box flexDirection="row" backgroundColor={line.type === "add" ? theme.diff.background.added : line.type === "del" ? theme.diff.background.removed : undefined}>
                        <text fg={theme.diff.lineNumber.text} width={5} textAlign="right">
                          {line.oldLine ?? ""}
                        </text>
                        <text fg={theme.diff.lineNumber.text} width={5} textAlign="right">
                          {line.newLine ?? ""}
                        </text>
                        <text
                          fg={
                            line.type === "add"
                              ? theme.diff.text.added
                              : line.type === "del"
                                ? theme.diff.text.removed
                                : line.type === "hunk"
                                  ? theme.diff.text.hunkHeader
                                  : theme.diff.text.context
                          }
                          paddingLeft={1}
                          flexGrow={1}
                          wrapMode="none" truncate
                        >
                          {line.type === "add" ? "+" : line.type === "del" ? "-" : line.type === "context" ? " " : ""}
                          {line.text.replace(/\t/g, "  ")}
                        </text>
                      </box>
                      <For each={line.type === "del" ? at("LEFT", line.oldLine) : at("RIGHT", line.newLine)}>
                        {(comment) => (
                          <box border borderColor={theme.border.base} paddingX={1} marginLeft={11} flexDirection="column">
                            <text fg={theme.text.muted}>
                              @{comment.author} · {relativeTime(comment.createdAt)}
                            </text>
                            <text fg={theme.text.base} wrapMode="word">
                              {comment.body.trim()}
                            </text>
                          </box>
                        )}
                      </For>
                    </box>
                  )}
                </For>
              </Show>
            </box>
          </Show>
        </box>
      )}
    </Show>
  )
}

function Checks(props: { pull: PullDetail }) {
  const { theme, check } = useColors()
  const checks = () => [...props.pull.checkRuns].sort((a, b) => ORDER[a.state] - ORDER[b.state])
  return (
    <box flexDirection="column">
      <Show when={checks().length} fallback={<text fg={theme.text.faint}>No checks reported for the latest commit.</text>}>
        <For each={checks()}>
          {(item) => (
            <text fg={check(item.state)} wrapMode="none" truncate>
              {checkGlyph(item.state)} {item.workflow ? `${item.workflow} / ` : ""}
              {item.name} <span style={{ fg: theme.text.muted }}>{item.conclusion ?? item.status}</span>
            </text>
          )}
        </For>
      </Show>
    </box>
  )
}

function Conversation(props: { pull: PullDetail }) {
  const { theme, review } = useColors()
  const threads = () => props.pull.threads.filter((thread) => !thread.isResolved)
  return (
    <box flexDirection="column" gap={1}>
      <Show when={threads().length}>
        <text fg={theme.text.muted}>
          <b>UNRESOLVED REVIEW THREADS · {threads().length}</b>
        </text>
        <For each={threads()}>
          {(thread) => (
            <box flexDirection="column" border borderColor={theme.border.base} paddingX={1}>
              <text fg={theme.text.muted}>
                {thread.path}
                {thread.line ? `:${thread.line}` : ""}
                {thread.isOutdated ? " (outdated)" : ""}
              </text>
              <For each={thread.comments}>
                {(comment) => (
                  <text fg={theme.text.base} wrapMode="word">
                    <b>@{comment.author}</b>: {comment.body.trim()}
                  </text>
                )}
              </For>
            </box>
          )}
        </For>
      </Show>
      <Show when={props.pull.timeline.length} fallback={<text fg={theme.text.faint}>No comments yet.</text>}>
        <For each={props.pull.timeline}>
          {(entry) => (
            <box flexDirection="column">
              <text fg={entry.state ? review(entry.state) : theme.text.muted}>
                @{entry.author}
                {entry.state ? ` ${reviewStateLabel(entry.state)}` : ""} · {relativeTime(entry.createdAt)}
              </text>
              <Show when={entry.body.trim()}>
                <text fg={theme.text.base} wrapMode="word">
                  {entry.body.replace(/\r\n?/g, "\n").trim()}
                </text>
              </Show>
            </box>
          )}
        </For>
      </Show>
    </box>
  )
}

export function PullPage(props: { repo: string; number: number; from?: string }) {
  const context = usePlugin()
  const theme = context.theme
  const ref = () => ({ repo: props.repo, number: props.number })
  const { pull, error, load } = usePull(ref)
  const [tab, setTab] = createSignal<Tab>("overview")
  const [files, setFiles] = createSignal<PullFiles>()
  const [file, setFile] = createSignal(0)
  let scroll: ScrollBoxRenderable | undefined

  const showTab = (next: Tab) => {
    setTab(next)
    scroll?.scrollTo(0)
    if (next === "files" && !files())
      void gh(context)
        .pullFiles(ref())
        .then(setFiles)
        .catch((cause) => fail(context, "Couldn't load the changes", cause))
  }

  const target = async () => {
    const value = pull()
    if (value?.link?.sessionID) return { sessionID: value.link.sessionID, directory: value.link.directory }
    if (value?.agentMerge) return { sessionID: value.agentMerge.sessionID, directory: value.agentMerge.directory }
    if (!props.from) return undefined
    const session = await currentSession(context)
    if (!session) return undefined
    const status = await gh(context)
      .branch({ directory: session.directory })
      .catch(() => undefined)
    return status?.pull?.repo === props.repo && status.pull.number === props.number ? session : undefined
  }

  const review = async (event: ReviewEvent) => {
    try {
      let body = ""
      if (event === "APPROVE") {
        const ok = await context.ui.dialog.confirm({ title: `Approve #${props.number}?`, message: pull()?.title ?? "" })
        if (!ok) return
      } else {
        const value = await context.ui.dialog.prompt({
          title: event === "REQUEST_CHANGES" ? "Request changes" : "Comment on the review",
          placeholder: "Your feedback (Markdown)",
        })
        if (!value?.trim()) return
        body = value
      }
      await gh(context).review({ ...ref(), event, body, comments: [] })
      context.ui.toast.show({ message: event === "APPROVE" ? "Approved" : "Review submitted", variant: "success" })
    } catch (cause) {
      fail(context, "Couldn't submit the review", cause)
    }
  }

  const comment = async () => {
    const body = await context.ui.dialog.prompt({ title: `Comment on #${props.number}`, placeholder: "Markdown" })
    if (!body?.trim()) return
    await gh(context)
      .comment({ ...ref(), body })
      .then(() => context.ui.toast.show({ message: "Commented", variant: "success" }))
      .catch((cause) => fail(context, "Couldn't comment", cause))
  }

  const back = () => {
    if (props.from) goToSession(context, props.from)
    else context.ui.router.navigate({ type: "plugin", name: "work" })
  }

  const scrollBy = (delta: number) => scroll?.scrollBy(delta)
  const step = (delta: number) => {
    if (tab() === "files" && files()) setFile((value) => Math.max(0, Math.min(files()!.files.length - 1, value + delta)))
    else scrollBy(delta * 2)
  }

  context.keymap.layer(() => ({
    priority: 20,
    commands: [
      { bind: "1", run: () => showTab("overview") },
      { bind: "2", run: () => showTab("files") },
      { bind: "3", run: () => showTab("checks") },
      { bind: "4", run: () => showTab("conversation") },
      { bind: "tab", run: () => showTab(TABS[(TABS.indexOf(tab()) + 1) % TABS.length]) },
      { bind: "j", run: () => step(1) },
      { bind: "down", run: () => step(1) },
      { bind: "k", run: () => step(-1) },
      { bind: "up", run: () => step(-1) },
      { bind: "pagedown", run: () => scrollBy(20) },
      { bind: "pageup", run: () => scrollBy(-20) },
      { bind: "a", run: () => void review("APPROVE") },
      { bind: "x", run: () => void review("REQUEST_CHANGES") },
      { bind: "c", run: () => void comment() },
      { bind: "m", run: () => void mergeFlow(context, ref()) },
      { bind: "s", run: () => void startSession(context, { ...ref(), kind: "pull" }) },
      { bind: "v", run: () => void startSession(context, { ...ref(), kind: "pull" }, "review", "plan") },
      { bind: "f", run: async () => void sendPrompt(context, ref(), "fix-checks", await target()) },
      { bind: "e", run: async () => void sendPrompt(context, ref(), "address-feedback", await target()) },
      { bind: "shift+a", run: async () => void agentMergeFlow(context, ref(), await target()) },
      {
        bind: "g",
        run: async () => {
          const value = await target()
          if (value) goToSession(context, value.sessionID)
          else context.ui.toast.show({ message: "No session for this pull request yet: press s to start one" })
        },
      },
      { bind: "o", run: () => openUrl(pull()?.url ?? `https://github.com/${props.repo}/pull/${props.number}`) },
      { bind: "r", run: () => void load() },
      { bind: "escape", run: back },
    ],
  }))

  return (
    <box flexDirection="column" flexGrow={1} paddingX={2} paddingY={1}>
      <Show
        when={pull()}
        fallback={
          <text fg={error() ? theme.text.feedback.error.base : theme.text.faint} wrapMode="word">
            {error() ? `Couldn't load ${props.repo}#${props.number}: ${error()}` : `Loading ${props.repo}#${props.number}…`}
          </text>
        }
      >
        {(value) => (
          <>
            <text fg={theme.text.muted}>{value().repo}</text>
            <PullSummary pull={value()} />
            <box flexDirection="row" gap={2} marginTop={1}>
              <For each={TABS}>
                {(item, index) => (
                  <text fg={tab() === item ? theme.text.base : theme.text.faint} onMouseDown={() => showTab(item)}>
                    {tab() === item ? <u>{`${index() + 1} ${item}`}</u> : `${index() + 1} ${item}`}
                    {item === "files" ? ` (${value().changedFiles})` : item === "checks" ? ` (${value().checksSummary.total})` : item === "conversation" ? ` (${value().timeline.length})` : ""}
                  </text>
                )}
              </For>
            </box>
            <scrollbox ref={(element: ScrollBoxRenderable) => (scroll = element)} flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} marginTop={1}>
              <Switch>
                <Match when={tab() === "overview"}>
                  <Overview pull={value()} />
                </Match>
                <Match when={tab() === "files"}>
                  <Files files={files()} selected={file()} />
                </Match>
                <Match when={tab() === "checks"}>
                  <Checks pull={value()} />
                </Match>
                <Match when={tab() === "conversation"}>
                  <Conversation pull={value()} />
                </Match>
              </Switch>
            </scrollbox>
          </>
        )}
      </Show>
      <text fg={theme.text.faint} marginTop={1} wrapMode="none" truncate>
        1-4 tabs · j/k move · s session · v review · f fix checks · e feedback · A agent merge · a approve · x changes · c comment · m merge · g session · o browser · esc back
      </text>
    </box>
  )
}

export function goToPull(context: ReturnType<typeof usePlugin>, ref: ItemRef, from?: string) {
  context.ui.router.navigate({ type: "plugin", name: "pr", data: { ...ref, from } })
}

export { goToSession }
