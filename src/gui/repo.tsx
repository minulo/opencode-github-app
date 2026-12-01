import { createEffect, createMemo, createSignal, For, onMount, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { RepoEntry } from "../shared/types"
import { itemKey } from "../shared/types"
import type { definition } from "./definition"
import { listRepo, newIssue, newSession } from "./actions"
import type { ListView } from "./model"
import type { RepoTab } from "./nav"
import { SessionRow } from "./sidebar"
import { useState } from "./state"
import { ItemRow } from "./work"
import { bounce } from "./bounce"

type Filter = "open" | "closed"

/**
 * A repository's page: its pull requests and issues, open or closed, with a search, as github.com/owner/repo/pulls
 * and /issues show them, and the sessions working in it.
 */
export function RepoView(props: { repo: string; tab?: RepoTab; onTab: (tab: RepoTab) => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const tab = () => props.tab ?? "pulls"
  const kind = () => (tab() === "pulls" ? ("pull" as const) : ("issue" as const))
  const [filter, setFilter] = createSignal<Filter>("open")
  const [text, setText] = createSignal("")
  const [query, setQuery] = createSignal("")
  const [busy, setBusy] = createSignal(false)

  /** What the app knows of the repository: whether it is cloned and pinned. A repository reached by a link may be unknown. */
  const entry = createMemo<RepoEntry | undefined>(
    () => state.repositories()?.repos.find((repo) => repo.repo === props.repo) ?? state.repoResults()?.find((repo) => repo.repo === props.repo),
  )
  const url = () => entry()?.url ?? `https://github.com/${props.repo}`
  const sessions = () => state.sessions().filter((session) => session.repo === props.repo)

  const view = createMemo<ListView>(() => ({
    id: `repo:${props.repo}:${filter()}:${query()}`,
    label: `${filter()} ${tab()}`,
    query: `${kind() === "pull" ? "is:pr" : "is:issue"} is:${filter()} ${query()}`.trim(),
    repo: props.repo,
  }))
  const key = () => `${kind()}/${view().id}`
  const items = () => {
    const value = state.lists[key()]
    return value && "items" in value ? value.items : undefined
  }
  const error = () => {
    const value = state.lists[key()]
    return value && "error" in value ? value.error : undefined
  }

  onMount(() => {
    void state.loadSessions()
    if (!state.repositories()) void state.loadRepositories()
    if (!state.inbox()) void state.loadInbox()
  })
  createEffect(() => {
    const value = state.lists[key()]
    if (!value || Date.now() - value.at > 60_000) void state.loadList(kind(), view())
  })

  const clone = async () => {
    setBusy(true)
    try {
      const found = await state.gh().resolveRepo({ repo: props.repo })
      const ok = await ctx.dialogs.confirm({ title: `Clone ${props.repo}?`, description: `Clone it into ${found.cloneTarget}?`, confirm: "Clone" })
      if (!ok) return
      await state.gh().cloneRepo({ repo: props.repo })
      void state.loadRepositories(true)
      ctx.toast.show({ variant: "success", title: `Cloned ${props.repo}` })
    } catch (cause) {
      ctx.toast.show({ variant: "error", title: "Couldn't clone the repository", description: errorMessage(cause) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="gha-view">
      <header class="gha-pull-header">
        <div class="gha-pull-title">
          <span class="gha-item-icon">
            <ui.Icon name={entry()?.isPrivate ? "lock" : "folder"} />
          </span>
          <h3>{props.repo}</h3>
          <span class="gha-spacer" />
          <ui.Tooltip value="Refresh">
            <ui.IconButton
              icon="refresh"
              label="Refresh"
              variant="ghost"
              size="small"
              busy={state.listLoading(key())}
              onClick={() => {
                void state.loadList(kind(), view(), true)
                void state.loadSessions(true)
              }}
            />
          </ui.Tooltip>
        </div>
        <Show when={entry()?.description}>
          <div class="gha-repo-description">{entry()!.description}</div>
        </Show>
        <div class="gha-row-meta">
          <Show when={entry()?.local} fallback={<span class="gha-chip gha-chip-remote">not cloned</span>}>
            <span class="gha-chip gha-chip-local" title={entry()!.local!.directory}>
              local{entry()!.local!.branch ? ` · ${entry()!.local!.branch}` : ""}
            </span>
          </Show>
          <Show when={entry()?.isPrivate}>
            <span class="gha-chip">private</span>
          </Show>
          <Show when={entry()?.isFork}>
            <span class="gha-chip">fork</span>
          </Show>
          <Show when={entry()?.isArchived}>
            <span class="gha-chip gha-chip-muted">archived</span>
          </Show>
        </div>
        <div class="gha-actions">
          <Show
            when={entry()?.local}
            fallback={
              <ui.Button size="small" icon="download" busy={busy()} onClick={() => void clone()}>
                Clone
              </ui.Button>
            }
          >
            <ui.Button size="small" variant="contrast" icon="new-session" onClick={() => newSession(ctx, props.repo)}>
              New session
            </ui.Button>
          </Show>
          <ui.Button size="small" icon="plus-small" onClick={() => newIssue(ctx, props.repo)}>
            New issue
          </ui.Button>
          <ui.Button size="small" variant="ghost" icon="check" onClick={() => void listRepo(ctx, props.repo, !state.inList(props.repo))}>
            {state.inList(props.repo) ? "Remove from list" : "Add to list"}
          </ui.Button>
          <ui.Button size="small" variant="ghost" icon="square-arrow-top-right" onClick={() => ctx.system.openExternal(url())}>
            GitHub
          </ui.Button>
        </div>
      </header>
      <nav class="gha-tabs" role="tablist">
        <For
          each={
            [
              { id: "pulls", label: "Pull requests", count: entry()?.openPulls },
              { id: "issues", label: "Issues", count: entry()?.openIssues },
            ] as const
          }
        >
          {(value) => (
            <button role="tab" class={`gha-tab ${tab() === value.id ? "gha-tab-active" : ""}`} aria-selected={tab() === value.id} onClick={() => props.onTab(value.id)}>
              {value.label}
              <Show when={value.count}>
                <span class="gha-count">{value.count}</span>
              </Show>
            </button>
          )}
        </For>
      </nav>
      <div class="gha-hub-chips" role="tablist">
        <For each={["open", "closed"] as const}>
          {(value) => (
            <button
              class={`gha-hub-chip${filter() === value ? " gha-hub-chip-active" : ""}`}
              role="tab"
              aria-selected={filter() === value}
              onClick={() => setFilter(value)}
            >
              {value === "open" ? "Open" : "Closed"}
            </button>
          )}
        </For>
      </div>
      <div class="gha-hub-search">
        <ui.Icon name="magnifying-glass" size="small" />
        <input
          class="gha-search-input"
          type="search"
          placeholder={`Search ${tab() === "pulls" ? "pull requests" : "issues"} in ${props.repo}, then press Enter`}
          value={text()}
          onInput={(event) => {
            setText(event.currentTarget.value)
            if (!event.currentTarget.value) setQuery("")
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") setQuery(text().trim())
            if (event.key === "Escape") {
              setText("")
              setQuery("")
            }
          }}
        />
      </div>
      <div class="gha-scroll" ref={bounce}>
        <Show when={sessions().length > 0 && filter() === "open" && !query()}>
          <section class="gha-section">
            <div class="gha-section-header gha-section-header-static">
              <span class="gha-section-title">Sessions</span>
              <span class="gha-count">{sessions().length}</span>
            </div>
            <div class="gha-list">
              <For each={sessions()}>{(session) => <SessionRow session={session} showRepo={false} />}</For>
            </div>
          </section>
        </Show>
        <Show when={error()}>
          <div class="gha-error">
            <strong>Couldn't load {props.repo}.</strong>
            <span>{error()}</span>
            <ui.Button size="small" onClick={() => void state.loadList(kind(), view(), true)}>
              Try again
            </ui.Button>
          </div>
        </Show>
        <Show
          when={items()}
          fallback={
            <Show when={!error()}>
              <div class="gha-empty gha-center">
                <ui.Loader size="large" />
              </div>
            </Show>
          }
        >
          {(list) => (
            <Show
              when={list().length > 0}
              fallback={
                <div class="gha-empty">
                  No {filter()} {tab() === "pulls" ? "pull requests" : "issues"}
                  {query() ? " match." : "."}
                </div>
              }
            >
              <div class="gha-list">
                <For each={list()}>
                  {(item) => (
                    <ItemRow
                      item={item}
                      link={state.inbox()?.links[itemKey(item)]}
                      showRepo={false}
                      onOpen={(picked) => (picked.kind === "pull" ? state.openPull(picked) : state.openIssue(picked))}
                    />
                  )}
                </For>
              </div>
            </Show>
          )}
        </Show>
      </div>
    </div>
  )
}
