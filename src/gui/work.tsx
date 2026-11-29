import { createEffect, createMemo, createSignal, For, on, onMount, Show, type JSX } from "solid-js"
import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { AgentMergeJob, IssueSummary, Item, PullSummary, SessionLink } from "../shared/types"
import { itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS, agentMergeTone, checkGlyph, matches, relativeTime, repoName, reviewLabel } from "../shared/format"
import type { definition } from "./definition"
import { startSession } from "./actions"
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
            <Show when={pull().checks !== "none"}>
              <span class={`gha-chip gha-check-${pull().checks}`} title={`Checks: ${pull().checks}`}>
                {checkGlyph(pull().checks)}
              </span>
            </Show>
            <Show when={reviewLabel(pull().reviewDecision)}>
              <span class={`gha-chip gha-review-${pull().reviewDecision?.toLowerCase()}`}>{reviewLabel(pull().reviewDecision)}</span>
            </Show>
            <Show when={pull().isDraft}>
              <span class="gha-chip">Draft</span>
            </Show>
          </>
        )}
      </Show>
      <Show when={props.item.kind === "issue" && (props.item as IssueSummary)}>
        {(issue) => (
          <For each={issue().labels.slice(0, 3)}>
            {(label) => (
              <span class="gha-label" style={{ "--gha-label": `#${label.color}` } as JSX.CSSProperties}>
                {label.name}
              </span>
            )}
          </For>
        )}
      </Show>
    </>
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
        <div class="gha-row-title">{props.item.title}</div>
        <div class="gha-row-meta">
          <span>
            {props.showRepo === false ? "" : `${repoName(props.item.repo)} `}#{props.item.number}
          </span>
          <span>· {relativeTime(props.item.updatedAt)}</span>
          <Show when={props.item.author && props.item.kind === "pull"}>
            <span>· @{props.item.author}</span>
          </Show>
          <Chips item={props.item} />
          <Show when={props.link}>
            <span class="gha-chip gha-chip-session" title={props.link!.branch}>
              <ui.Icon name="outline-worktree" size="small" />
              {props.link!.sessionID ? "session" : "worktree"}
            </span>
          </Show>
        </div>
      </div>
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

function Section(props: { id: string; title: string; count: number; empty: string; loading?: boolean; children: JSX.Element }) {
  const ctx = usePlugin<typeof definition>()
  const collapsed = () => ctx.stores.prefs.value.collapsed.includes(props.id)
  const toggle = () =>
    ctx.stores.prefs.update((draft) => {
      draft.collapsed = collapsed() ? draft.collapsed.filter((id) => id !== props.id) : [...draft.collapsed, props.id]
      return undefined
    })
  return (
    <section class="gha-section">
      <button class="gha-section-header" onClick={toggle} aria-expanded={!collapsed()}>
        <ctx.ui.Icon name={collapsed() ? "chevron-right" : "chevron-down"} size="small" />
        <span class="gha-section-title">{props.title}</span>
        <span class="gha-count">{props.count}</span>
      </button>
      <Show when={!collapsed()}>
        <Show when={props.count > 0} fallback={<div class="gha-empty">{props.loading ? "Loading…" : props.empty}</div>}>
          <div class="gha-list">{props.children}</div>
        </Show>
      </Show>
    </section>
  )
}

function JobRow(props: { job: AgentMergeJob; onOpen: (item: { repo: string; number: number }) => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  return (
    <div class="gha-row" role="button" tabIndex={0} onClick={() => props.onOpen(props.job)}>
      <span class={`gha-item-icon gha-tone-${agentMergeTone(props.job) ?? "muted"}`}>
        <ui.Icon name={props.job.status === "fixing" || props.job.status === "merging" ? ctx.icons.working : ctx.icons.agent} size="small" />
      </span>
      <div class="gha-row-main">
        <div class="gha-row-title">{props.job.title}</div>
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

export function WorkView(props: { session?: MountedSession; onOpen: (item: Item | { repo: string; number: number; kind?: undefined }) => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const [query, setQuery] = createSignal("")
  const [results, setResults] = createSignal<Item[]>()
  const [searching, setSearching] = createSignal(false)
  const [searchError, setSearchError] = createSignal<string>()

  onMount(() => {
    if (!state.inbox() || Date.now() - state.inbox()!.fetchedAt > 60_000) void state.loadInbox()
    void state.loadJobs()
  })

  const directory = () => props.session?.directory
  createEffect(
    on(directory, (value) => {
      if (value && !state.repos[value]) void state.loadRepo(value)
    }),
  )

  const inbox = () => state.inbox()
  const links = () => inbox()?.links ?? {}
  const filter = <T extends Item>(items: readonly T[] | undefined) => (items ?? []).filter((item) => matches(item, query()))
  const repo = createMemo(() => {
    const value = directory() ? state.repos[directory()!] : undefined
    return value && "repo" in value ? value : undefined
  })
  const repoError = () => {
    const value = directory() ? state.repos[directory()!] : undefined
    return value && "error" in value ? value.error : undefined
  }
  const jobs = () => Object.values(state.jobs).filter(Boolean)

  const search = async () => {
    const text = query().trim()
    if (!text) return setResults(undefined)
    setSearching(true)
    setSearchError(undefined)
    try {
      setResults((await state.gh().search({ query: text })).items)
    } catch (error) {
      setSearchError(errorMessage(error))
    } finally {
      setSearching(false)
    }
  }

  const refresh = () => {
    void state.loadInbox(true)
    void state.loadJobs()
    if (directory()) void state.loadRepo(directory()!, true)
  }

  const link = (item: Item) => links()[itemKey(item)] ?? repo()?.links[itemKey(item)]

  return (
    <div class="gha-view">
      <header class="gha-header">
        <div class="gha-header-title">
          <ctx.ui.Icon name="github" />
          <span>My Work</span>
        </div>
        <Show when={inbox()}>
          {(value) => (
            <span class="gha-muted gha-ellipsis">
              @{value().viewer} · updated {relativeTime(value().fetchedAt)}
            </span>
          )}
        </Show>
        <span class="gha-spacer" />
        <ctx.ui.Tooltip value="Refresh">
          <ctx.ui.IconButton icon="refresh" label="Refresh" variant="ghost" busy={state.inboxLoading()} onClick={refresh} />
        </ctx.ui.Tooltip>
      </header>
      <div class="gha-search">
        <ctx.ui.Icon name="magnifying-glass" size="small" />
        <input
          class="gha-search-input"
          type="search"
          placeholder="Filter, or press Enter to search GitHub"
          value={query()}
          onInput={(event) => {
            setQuery(event.currentTarget.value)
            if (!event.currentTarget.value) setResults(undefined)
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") void search()
            if (event.key === "Escape") {
              setQuery("")
              setResults(undefined)
            }
          }}
        />
        <Show when={searching()}>
          <ctx.ui.Loader size="small" />
        </Show>
      </div>
      <div class="gha-scroll">
        <Show when={state.inboxError()}>
          <div class="gha-error">
            <strong>Couldn't load your GitHub work.</strong>
            <span>{state.inboxError()}</span>
            <ctx.ui.Button size="small" onClick={() => void state.loadInbox(true)}>
              Try again
            </ctx.ui.Button>
          </div>
        </Show>
        <Show when={results() || searchError()}>
          <Section id="search" title="Search results" count={results()?.length ?? 0} empty={searchError() ?? "Nothing found"}>
            <For each={results()}>{(item) => <ItemRow item={item} link={link(item)} onOpen={props.onOpen} />}</For>
          </Section>
        </Show>
        <Show when={jobs().length > 0}>
          <Section id="agent-merge" title="Agent Merge" count={jobs().length} empty="">
            <For each={jobs()}>{(job) => <JobRow job={job} onOpen={(ref) => props.onOpen({ ...ref, kind: "pull" } as Item)} />}</For>
          </Section>
        </Show>
        <Section
          id="reviews"
          title="Review requests"
          count={filter(inbox()?.reviewRequests).length}
          loading={!inbox()}
          empty="No reviews waiting on you"
        >
          <For each={filter(inbox()?.reviewRequests)}>{(item) => <ItemRow item={item} link={link(item)} onOpen={props.onOpen} />}</For>
        </Section>
        <Section id="pulls" title="Your pull requests" count={filter(inbox()?.pulls).length} loading={!inbox()} empty="No open pull requests">
          <For each={filter(inbox()?.pulls)}>{(item) => <ItemRow item={item} link={link(item)} onOpen={props.onOpen} />}</For>
        </Section>
        <Section id="issues" title="Assigned issues" count={filter(inbox()?.issues).length} loading={!inbox()} empty="No issues assigned to you">
          <For each={filter(inbox()?.issues)}>{(item) => <ItemRow item={item} link={link(item)} onOpen={props.onOpen} />}</For>
        </Section>
        <Show when={directory() && (repo() || repoError() === undefined)}>
          <Section
            id="repo-pulls"
            title={repo() ? `${repo()!.repo}: pull requests` : "This repository: pull requests"}
            count={filter(repo()?.pulls).length}
            loading={!repo()}
            empty="No open pull requests"
          >
            <For each={filter(repo()?.pulls)}>
              {(item) => <ItemRow item={item} link={link(item)} showRepo={false} onOpen={props.onOpen} />}
            </For>
          </Section>
          <Section
            id="repo-issues"
            title={repo() ? `${repo()!.repo}: issues` : "This repository: issues"}
            count={filter(repo()?.issues).length}
            loading={!repo()}
            empty="No open issues"
          >
            <For each={filter(repo()?.issues)}>
              {(item) => <ItemRow item={item} link={link(item)} showRepo={false} onOpen={props.onOpen} />}
            </For>
          </Section>
        </Show>
      </div>
    </div>
  )
}
