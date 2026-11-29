/** @jsxImportSource @opentui/solid */
import { createSignal, onCleanup, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/tui"
import type { PanelInput } from "@opencode/plugin/tui/context"
import type { BranchStatus } from "../shared/types"
import { AGENT_MERGE_LABELS, checkGlyph, checkLabel, reviewLabel } from "../shared/format"
import { createPullFlow, gh } from "./api"
import { PullSummary, usePull } from "./pull"

/** The branch status of a session's folder, kept fresh on events, on an interval, and when the agent finishes. */
export function useBranch(sessionID: () => string) {
  const context = usePlugin()
  const [status, setStatus] = createSignal<BranchStatus>()
  const directory = () => context.data.session.get(sessionID())?.location.directory as string | undefined
  const load = async (refresh = false) => {
    const value = directory()
    if (!value) return
    const result = await gh(context)
      .branch({ directory: value, refresh })
      .catch(() => undefined)
    if (result && directory() === value) setStatus(result)
  }
  void load()
  const timer = setInterval(() => void load(), 60_000)
  const offChanged = gh(context).events.on("changed", (event) => {
    if (!event.data.directory || event.data.directory === directory() || event.data.scope === "pull") void load()
  })
  const offJobs = gh(context).events.on("agentMerge", (event) => {
    if (event.data.job.directory === directory()) void load()
  })
  const offIdle = context.data.on("session.execution.succeeded", (event) => {
    if ((event.data as { sessionID?: string }).sessionID === sessionID()) void load(true)
  })
  onCleanup(() => {
    clearInterval(timer)
    offChanged()
    offJobs()
    offIdle()
  })
  return { status, load, directory }
}

export function Sidebar(props: { sessionID: string }) {
  const context = usePlugin()
  const theme = context.theme
  const { status } = useBranch(() => props.sessionID)
  const checkColor = (state: string) =>
    state === "failure"
      ? theme.text.feedback.error.base
      : state === "pending"
        ? theme.text.feedback.warning.base
        : state === "success"
          ? theme.text.feedback.success.base
          : theme.text.muted
  return (
    <Show when={status()?.repo ? status() : undefined}>
      {(value) => (
        <box flexDirection="column" marginTop={1}>
          <text fg={theme.text.base}>
            <b>GitHub</b>
          </text>
          <Show
            when={value().pull}
            fallback={
              <text fg={theme.text.muted} wrapMode="word">
                {value().branch ?? "detached"}
                {value().branch && value().branch !== value().defaultBranch ? " · no pull request · /create-pr" : ""}
              </text>
            }
          >
            {(pull) => (
              <>
                <text fg={theme.text.base} wrapMode="none" truncate>
                  #{pull().number} {pull().title}
                </text>
                <text fg={checkColor(pull().checks)} wrapMode="none" truncate>
                  {checkGlyph(pull().checks)} {checkLabel(pull().checks, pull().checksSummary)}
                </text>
                <Show when={reviewLabel(pull().reviewDecision)}>
                  <text fg={pull().reviewDecision === "APPROVED" ? theme.text.feedback.success.base : theme.text.muted}>
                    {reviewLabel(pull().reviewDecision)}
                  </text>
                </Show>
                <Show when={value().agentMerge}>
                  {(job) => (
                    <text fg={theme.text.feedback.info.base} wrapMode="word">
                      Agent Merge: {AGENT_MERGE_LABELS[job().status]} · {job().detail}
                    </text>
                  )}
                </Show>
                <text fg={theme.text.faint}>/pr for details</text>
              </>
            )}
          </Show>
        </box>
      )}
    </Show>
  )
}

function PanelPull(props: { repo: string; number: number }) {
  const context = usePlugin()
  const { pull, error } = usePull(() => ({ repo: props.repo, number: props.number }))
  return (
    <Show when={pull()} fallback={<text fg={context.theme.text.faint}>{error() ?? "Loading…"}</text>}>
      {(value) => <PullSummary pull={value()} compact />}
    </Show>
  )
}

export function SessionPanel(props: { panel: PanelInput }) {
  const context = usePlugin()
  const theme = context.theme
  const { status, directory, load } = useBranch(() => props.panel.sessionID)
  context.keymap.layer(() => ({
    commands: [
      { bind: "f", run: () => props.panel.toggleFullscreen() },
      { bind: "escape", run: () => props.panel.close() },
      { bind: "r", run: () => void load(true) },
      {
        bind: "o",
        run: () => {
          const pull = status()?.pull
          if (pull)
            context.ui.router.navigate({ type: "plugin", name: "pr", data: { repo: pull.repo, number: pull.number, from: props.panel.sessionID } })
        },
      },
      {
        bind: "p",
        run: async () => {
          const value = directory()
          if (!value || status()?.pull) return
          if (await createPullFlow(context, value)) void load(true)
        },
      },
    ],
  }))
  return (
    <box flexDirection="column" paddingX={1} flexGrow={1}>
      <Show when={status()} fallback={<text fg={theme.text.faint}>Loading…</text>}>
        {(value) => (
          <Show
            when={value().pull}
            fallback={
              <text fg={theme.text.muted} wrapMode="word">
                {value().repo
                  ? `${value().branch ?? "detached HEAD"} · no pull request${value().branch && value().branch !== value().defaultBranch ? " · press p to create one" : ""}`
                  : "This session's folder isn't a GitHub repository."}
              </text>
            }
          >
            {(pull) => <PanelPull repo={pull().repo} number={pull().number} />}
          </Show>
        )}
      </Show>
      <text fg={theme.text.faint} marginTop={1}>
        o open full view · p create PR · r refresh · f fullscreen · esc close
      </text>
    </box>
  )
}
