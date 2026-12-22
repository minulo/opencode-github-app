import { createSignal, For, Show, type JSX } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { AgentMergeJob, Item, Label, Person, PullSummary, SessionLink } from "../shared/types"
import { AGENT_MERGE_LABELS, agentMergeTone, checkGlyph, relativeTime, repoName, reviewLabel } from "../shared/format"
import type { definition } from "./definition"
import { startSession } from "./actions"
import { Name } from "./name"
import { useState } from "./state"

export function itemIcon(ctx: ReturnType<typeof usePlugin<typeof definition>>, item: Item) {
  if (item.kind === "issue") return item.state === "OPEN" ? ctx.icons.issue : ctx.icons.issueClosed
  if (item.state === "MERGED") return ctx.icons.merged
  if (item.state === "CLOSED") return ctx.icons.closed
  return item.isDraft ? ctx.icons.draft : ctx.icons.pull
}

export function itemTone(item: Item) {
  if (item.state === "MERGED") return "merged"
  if (item.state === "CLOSED") return "closed"
  if (item.kind === "pull" && item.isDraft) return "draft"
  return "open"
}

export function Chips(props: { item: Item }) {
  return (
    <>
      <Show when={props.item.kind === "pull" && (props.item as PullSummary)}>
        {(pull) => (
          <>
            <Show when={reviewLabel(pull().reviewDecision)}>
              <span class={`gha-chip gha-review-${pull().reviewDecision?.toLowerCase()}`}>{reviewLabel(pull().reviewDecision)}</span>
            </Show>
            <Show when={pull().isDraft}>
              <span class="gha-chip">Draft</span>
            </Show>
          </>
        )}
      </Show>
      <Labels labels={props.item.labels ?? []} />
    </>
  )
}

/** A pull request's or issue's labels in their colours: the first three, then how many more, named on hover. */
export function Labels(props: { labels: readonly Label[] }) {
  const rest = () => props.labels.slice(3)
  return (
    <>
      <For each={props.labels.slice(0, 3)}>
        {(label) => (
          <span class="gha-label" style={{ "--gha-label": `#${label.color}` } as JSX.CSSProperties}>
            {label.name}
          </span>
        )}
      </For>
      <Show when={rest().length > 0}>
        <span class="gha-chip gha-label-more" title={rest().map((label) => label.name).join(", ")}>
          +{rest().length}
        </span>
      </Show>
    </>
  )
}

/** The people who worked on a pull request's branch: three faces that overlap, then how many more, all named on hover. */
export function Facepile(props: { people: readonly Person[] }) {
  const names = () => props.people.map((person) => (person.login ? `@${person.login}` : person.name)).join(", ")
  const rest = () => props.people.length - 3
  return (
    <Show when={props.people.length > 0}>
      <span class="gha-facepile" role="img" aria-label={`Worked on by ${names()}`} title={names()}>
        <For each={props.people.slice(0, 3)}>{(person) => <Avatar person={person} />}</For>
        <Show when={rest() > 0}>
          <span class="gha-avatar gha-avatar-more">+{rest()}</span>
        </Show>
      </span>
    </Show>
  )
}

/** A person's picture; their initials when it has none, or when it doesn't load. */
function Avatar(props: { person: Person }) {
  const [failed, setFailed] = createSignal(false)
  return (
    <Show when={props.person.avatar && !failed()} fallback={<span class="gha-avatar gha-avatar-initials">{initials(props.person)}</span>}>
      <img class="gha-avatar" src={props.person.avatar} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />
    </Show>
  )
}

function initials(person: Person) {
  const words = (person.login ?? person.name).replace(/\[bot\]$/, "").split(/[\s._-]+/).filter(Boolean)
  return (words.length > 1 ? words[0]![0]! + words[1]![0]! : (words[0] ?? "?").slice(0, 2)).toUpperCase()
}

/** How many lines a pull request adds and removes, as GitHub shows it. */
export function DiffStat(props: { additions: number; deletions: number }) {
  return (
    <span class="gha-diffstat" title={`${props.additions} line${props.additions === 1 ? "" : "s"} added, ${props.deletions} removed`}>
      <span class="gha-add">+{props.additions}</span>
      <span class="gha-del">−{props.deletions}</span>
    </span>
  )
}

export function ItemRow(props: { item: Item; link?: SessionLink; showRepo?: boolean; onOpen: (item: Item) => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const start = (intent?: "work" | "review") => startSession(ctx, { ...props.item, kind: props.item.kind }, intent)
  const menu = () => [
    { label: "Open", icon: "open-file" as const, onSelect: () => props.onOpen(props.item) },
    ...(props.link?.sessionID
      ? [{ label: "Go to its session", icon: "sessions-stack" as const, onSelect: () => state.openSession(props.link!.sessionID!) }]
      : []),
    { label: props.item.kind === "issue" ? "Work on it in a new session" : "Continue it in a new session", icon: "new-session" as const, onSelect: () => start("work") },
    ...(props.item.kind === "pull" ? [{ label: "Review it with the agent", icon: "review" as const, onSelect: () => start("review") }] : []),
    { type: "separator" as const },
    { label: "Open on GitHub", icon: "square-arrow-top-right" as const, onSelect: () => ctx.system.openExternal(props.item.url) },
    { label: "Copy link", icon: "copy" as const, onSelect: () => void ctx.system.copy(props.item.url) },
  ]
  return (
    <div
      class="gha-row"
      role="button"
      tabIndex={0}
      onClick={() => props.onOpen(props.item)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target === event.currentTarget) props.onOpen(props.item)
      }}
    >
      <span class={`gha-item-icon gha-tone-${itemTone(props.item)}`}>
        <ui.Icon name={itemIcon(ctx, props.item)} size="small" />
      </span>
      <div class="gha-row-main">
        <Name>{props.item.title}</Name>
        <div class="gha-row-meta">
          <span>
            {props.showRepo === false ? "" : `${repoName(props.item.repo)} `}#{props.item.number}
          </span>
          <Show when={props.item.kind === "pull" && (props.item as PullSummary).checks !== "none" && (props.item as PullSummary)}>
            {(pull) => (
              <span class={`gha-chip gha-check-${pull().checks}`} title={`Checks: ${pull().checks}`}>
                {checkGlyph(pull().checks)}
              </span>
            )}
          </Show>
          <Show when={props.item.author && props.item.kind === "pull"}>
            <span>@{props.item.author}</span>
          </Show>
          <span>{relativeTime(props.item.updatedAt)}</span>
          <Chips item={props.item} />
          <Show when={props.link}>
            <span class="gha-chip gha-chip-session" title={props.link!.branch}>
              <ui.Icon name="outline-worktree" size="small" />
              {props.link!.sessionID ? "session" : "worktree"}
            </span>
          </Show>
        </div>
      </div>
      <Show when={props.item.kind === "pull" && (props.item as PullSummary)}>
        {(pull) => (
          <>
            <Facepile people={pull().contributors ?? []} />
            <DiffStat additions={pull().additions} deletions={pull().deletions} />
          </>
        )}
      </Show>
      <div class="gha-row-actions" onClick={(event) => event.stopPropagation()}>
        <Show
          when={props.link?.sessionID}
          fallback={
            <ui.Tooltip value={props.item.kind === "issue" ? "Work on it in a new session" : "Start a session from it"}>
              <ui.IconButton icon="new-session" label="Start session" variant="ghost" size="small" onClick={() => start()} />
            </ui.Tooltip>
          }
        >
          <ui.Tooltip value="Go to its session">
            <ui.IconButton
              icon="sessions-stack"
              label="Go to its session"
              variant="ghost"
              size="small"
              onClick={() => state.openSession(props.link!.sessionID!)}
            />
          </ui.Tooltip>
        </Show>
        <ui.Menu label="More actions" trigger="icon" icon="outline-dots" placement="bottom-end" items={menu()} />
      </div>
    </div>
  )
}

export function JobRow(props: { job: AgentMergeJob; onOpen: (item: { repo: string; number: number }) => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  return (
    <div class="gha-row" role="button" tabIndex={0} onClick={() => props.onOpen(props.job)}>
      <span class={`gha-item-icon gha-tone-${agentMergeTone(props.job) ?? "muted"}`}>
        <ui.Icon name={props.job.status === "fixing" || props.job.status === "merging" ? ctx.icons.working : ctx.icons.agent} size="small" />
      </span>
      <div class="gha-row-main">
        <Name>{props.job.title}</Name>
        <div class="gha-row-meta">
          <span>
            {repoName(props.job.repo)} #{props.job.number}
          </span>
          <span class={`gha-chip gha-agent-${agentMergeTone(props.job) ?? "muted"}`}>{AGENT_MERGE_LABELS[props.job.status]}</span>
          <span class="gha-ellipsis">{props.job.detail}</span>
        </div>
      </div>
      <div class="gha-row-actions" onClick={(event) => event.stopPropagation()}>
        <ui.Tooltip value="Go to its session">
          <ui.IconButton icon="sessions-stack" label="Go to its session" variant="ghost" size="small" onClick={() => state.openSession(props.job.sessionID)} />
        </ui.Tooltip>
      </div>
    </div>
  )
}
