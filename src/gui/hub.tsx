import { createEffect, createMemo, createSignal, For, Match, onMount, Show, Switch, type JSX } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { GhStatus, GitHubNotification, Item, RepoEntry } from "../shared/types"
import { itemKey } from "../shared/types"
import { relativeTime, repoName } from "../shared/format"
import type { definition } from "./definition"
import { newIssue, newSession, pinRepo } from "./actions"
import { ISSUE_VIEWS, PULL_VIEWS, sessionTree, type Folder, type ListView, type SessionNode } from "./model"
import { useState } from "./state"
import { Chips, ItemRow, JobRow } from "./work"

type HubView = "sessions" | "pulls" | "issues"

const VIEW_LABELS: Record<HubView, string> = { sessions: "Sessions", pulls: "Pull requests", issues: "Issues" }

const ACTIVE_JOBS = new Set(["watching", "fixing", "waiting-review", "ready", "merging", "blocked"])

/** A choice the hub remembers between windows and restarts. Storage can be unavailable, so it never throws. */
function remembered(key: string) {
  try {
    return localStorage.getItem(key) ?? undefined
  } catch {
    return undefined
  }
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {}
}

function Badge(props: { children: JSX.Element; tone?: string }) {
  return <span class={`gha-chip${props.tone ? ` gha-chip-${props.tone}` : ""}`}>{props.children}</span>
}

function RepoRow(props: { repo: RepoEntry; onOpen: () => void; onSession: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [busy, setBusy] = createSignal(false)
  const menu = () => [
    { label: "Open repository", icon: "folder" as const, onSelect: props.onOpen },
    { label: "New session", icon: "new-session" as const, onSelect: props.onSession },
    { type: "separator" as const },
    {
      label: props.repo.pinned ? "Unpin from the top" : "Pin to the top",
      icon: "check" as const,
      onSelect: () => void pinRepo(ctx, props.repo.repo, !props.repo.pinned),
    },
    {
      label: "Open on GitHub",
      icon: "square-arrow-top-right" as const,
      onSelect: () => ctx.system.openExternal(props.repo.url),
    },
    {
      label: "Copy repository name",
      icon: "copy" as const,
      onSelect: () => void ctx.system.copy(props.repo.repo),
    },
    ...(props.repo.local
      ? [
          {
            label: "Copy checkout path",
            icon: "copy" as const,
            onSelect: () => void ctx.system.copy(props.repo.local!.directory),
          },
        ]
      : []),
  ]

  const clone = async () => {
    setBusy(true)
    try {
      const found = await state.gh().resolveRepo({ repo: props.repo.repo })
      const ok = await ctx.dialogs.confirm({
        title: `Clone ${props.repo.repo}?`,
        description: `It isn't cloned on this machine yet. Clone it into ${found.cloneTarget}?`,
        confirm: "Clone",
      })
      if (!ok) return
      await state.gh().cloneRepo({ repo: props.repo.repo })
      ctx.toast.show({ variant: "success", title: `Cloned ${props.repo.repo}` })
      void state.loadRepositories(true)
    } catch (error) {
      ctx.toast.show({ variant: "error", title: `Couldn't clone ${props.repo.repo}`, description: errorMessage(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="gha-row gha-repo-row" role="button" tabIndex={0} onClick={props.onOpen} onKeyDown={(event) => event.key === "Enter" && props.onOpen()}>
      <span class="gha-item-icon">
        <ui.Icon name={props.repo.isPrivate ? "lock" : props.repo.isFork ? "fork" : "folder"} size="small" />
      </span>
      <div class="gha-row-main">
        <div class="gha-row-title">
          <Show when={props.repo.pinned}>
            <span class="gha-pin" title="Pinned">
              <ui.Icon name="check" size="small" />
            </span>
          </Show>
          {props.repo.repo}
        </div>
        <div class="gha-row-meta">
          <Show when={props.repo.local} fallback={<Badge tone="remote">remote</Badge>}>
            <Badge tone="local">
              local{props.repo.local!.branch ? ` · ${props.repo.local!.branch}` : ""}
            </Badge>
          </Show>
          <Show when={props.repo.isPrivate}>
            <Badge>private</Badge>
          </Show>
          <Show when={props.repo.isFork}>
            <Badge>fork</Badge>
          </Show>
          <Show when={props.repo.isArchived}>
            <Badge tone="muted">archived</Badge>
          </Show>
          <Show when={(props.repo.openPulls ?? 0) + (props.repo.openIssues ?? 0) > 0}>
            <span>
              {props.repo.openPulls ?? 0} PR{props.repo.openPulls === 1 ? "" : "s"} · {props.repo.openIssues ?? 0} issue
              {props.repo.openIssues === 1 ? "" : "s"}
            </span>
          </Show>
          <Show when={props.repo.sessions > 0}>
            <span>· {props.repo.sessions} linked</span>
          </Show>
        </div>
        <Show when={props.repo.description}>
          <div class="gha-repo-description">{props.repo.description}</div>
        </Show>
      </div>
      <div class="gha-row-actions" onClick={(event) => event.stopPropagation()}>
        <Show
          when={props.repo.local}
          fallback={
            <ui.Tooltip value="Clone this repository">
              <ui.IconButton icon="download" label="Clone" variant="ghost" size="small" busy={busy()} onClick={() => void clone()} />
            </ui.Tooltip>
          }
        >
          <ui.Tooltip value="New session in this repository">
            <ui.IconButton icon="new-session" label="New session" variant="ghost" size="small" onClick={props.onSession} />
          </ui.Tooltip>
        </Show>
        <ui.Menu label="Repository actions" trigger="icon" icon="outline-dots" placement="bottom-end" items={menu()} />
      </div>
    </div>
  )
}

function RepoGroup(props: { title: string; repos: RepoEntry[]; empty?: string; onOpen: (repo: RepoEntry) => void }) {
  const ctx = usePlugin<typeof definition>()
  return (
    <Show when={props.repos.length > 0 || props.empty}>
      <section class="gha-section">
        <div class="gha-section-header gha-section-header-static">
          <span class="gha-section-title">{props.title}</span>
          <span class="gha-count">{props.repos.length}</span>
        </div>
        <Show when={props.repos.length > 0} fallback={<div class="gha-empty">{props.empty}</div>}>
          <div class="gha-list">
            <For each={props.repos}>
              {(repo) => (
                <RepoRow
                  repo={repo}
                  onOpen={() => props.onOpen(repo)}
                  onSession={() => newSession(ctx, repo.repo)}
                />
              )}
            </For>
          </div>
        </Show>
      </section>
    </Show>
  )
}

function RepoDetail(props: { repo: RepoEntry; onBack: () => void; onOpen: (repo: RepoEntry) => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [busy, setBusy] = createSignal(false)
  const data = () => {
    const value = state.repoItems[props.repo.repo]
    return value && "pulls" in value ? value : undefined
  }
  const error = () => {
    const value = state.repoItems[props.repo.repo]
    return value && "error" in value ? value.error : undefined
  }
  const sessions = () => state.sessions().filter((session) => session.repo === props.repo.repo)

  onMount(() => {
    void state.loadRepoItems(props.repo.repo)
    void state.loadSessions()
  })

  const clone = async () => {
    setBusy(true)
    try {
      const found = await state.gh().resolveRepo({ repo: props.repo.repo })
      const ok = await ctx.dialogs.confirm({
        title: `Clone ${props.repo.repo}?`,
        description: `Clone it into ${found.cloneTarget}?`,
        confirm: "Clone",
      })
      if (!ok) return
      await state.gh().cloneRepo({ repo: props.repo.repo })
      void state.loadRepositories(true)
      ctx.toast.show({ variant: "success", title: `Cloned ${props.repo.repo}` })
    } catch (cause) {
      ctx.toast.show({ variant: "error", title: "Couldn't clone the repository", description: errorMessage(cause) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="gha-hub-detail">
      <div class="gha-hub-detail-header">
        <ui.Button variant="ghost" size="small" icon="arrow-left" onClick={props.onBack}>
          Sessions
        </ui.Button>
        <span class="gha-spacer" />
        <ui.IconButton
          icon="refresh"
          label="Refresh"
          variant="ghost"
          size="small"
          busy={state.sessionsLoading()}
          onClick={() => {
            void state.loadRepoItems(props.repo.repo, true)
            void state.loadSessions(true)
            void state.loadRepositories(true)
          }}
        />
      </div>
      <div class="gha-scroll">
        <div class="gha-repo-hero">
          <div class="gha-repo-hero-title">
            <ui.Icon name={props.repo.isPrivate ? "lock" : "folder"} />
            <span class="gha-ellipsis">{props.repo.repo}</span>
            <Show when={props.repo.pinned}>
              <span class="gha-pin" title="Pinned">
                <ui.Icon name="check" size="small" />
              </span>
            </Show>
          </div>
          <Show when={props.repo.description}>
            <p class="gha-repo-description">{props.repo.description}</p>
          </Show>
          <div class="gha-row-meta">
            <Show when={props.repo.local}>
              <Badge tone="local">local</Badge>
            </Show>
            <Show when={props.repo.isPrivate}>
              <Badge>private</Badge>
            </Show>
            <Show when={props.repo.isFork}>
              <Badge>fork</Badge>
            </Show>
            <Show when={props.repo.defaultBranch}>
              <span class="gha-mono">{props.repo.defaultBranch}</span>
            </Show>
            <Show when={props.repo.permission}>
              <span>· {props.repo.permission?.toLowerCase()}</span>
            </Show>
          </div>
          <Show when={props.repo.local}>
            <div class="gha-repo-path gha-mono gha-ellipsis" title={props.repo.local!.directory}>
              {props.repo.local!.directory}
              <Show when={props.repo.local!.branch}> · {props.repo.local!.branch}</Show>
            </div>
          </Show>
          <div class="gha-actions">
            <Show
              when={props.repo.local}
              fallback={
                <ui.Button size="small" icon="download" busy={busy()} onClick={() => void clone()}>
                  Clone
                </ui.Button>
              }
            >
              <ui.Button size="small" variant="contrast" icon="new-session" onClick={() => newSession(ctx, props.repo.repo)}>
                New session
              </ui.Button>
            </Show>
            <ui.Button size="small" icon="square-arrow-top-right" onClick={() => ctx.system.openExternal(props.repo.url)}>
              GitHub
            </ui.Button>
            <ui.Button size="small" variant="ghost" icon="check" onClick={() => void pinRepo(ctx, props.repo.repo, !props.repo.pinned)}>
              {props.repo.pinned ? "Unpin" : "Pin"}
            </ui.Button>
          </div>
        </div>

        <Show when={error()}>
          <div class="gha-error">
            <strong>Couldn't load {props.repo.repo}.</strong>
            <span>{error()}</span>
            <ui.Button size="small" onClick={() => void state.loadRepoItems(props.repo.repo, true)}>
              Try again
            </ui.Button>
          </div>
        </Show>

        <Show when={sessions().length > 0}>
          <section class="gha-section">
            <div class="gha-section-header gha-section-header-static">
              <span class="gha-section-title">Sessions</span>
              <span class="gha-count">{sessions().length}</span>
            </div>
            <div class="gha-list">
              <For each={sessions()}>{(session) => <SessionRow session={session} />}</For>
            </div>
          </section>
        </Show>

        <Show when={data()} fallback={<Show when={!error()}>{<div class="gha-empty gha-center"><ctx.ui.Loader size="large" /></div>}</Show>}>
          {(value) => (
            <>
              <Show when={value().pulls.length > 0} fallback={<div class="gha-empty">No open pull requests.</div>}>
                <section class="gha-section">
                  <div class="gha-section-header gha-section-header-static">
                    <span class="gha-section-title">Pull requests</span>
                    <span class="gha-count">{value().pulls.length}</span>
                  </div>
                  <div class="gha-list">
                    <For each={value().pulls}>
                      {(item) => <ItemRow item={item as Item} showRepo={false} onOpen={(picked) => state.openPull(picked)} />}
                    </For>
                  </div>
                </section>
              </Show>
              <Show when={value().issues.length > 0}>
                <section class="gha-section">
                  <div class="gha-section-header gha-section-header-static">
                    <span class="gha-section-title">Issues</span>
                    <span class="gha-count">{value().issues.length}</span>
                  </div>
                  <div class="gha-list">
                    <For each={value().issues}>
                      {(item) => <ItemRow item={item as Item} showRepo={false} onOpen={(picked) => state.openIssue(picked)} />}
                    </For>
                  </div>
                </section>
              </Show>
            </>
          )}
        </Show>
      </div>
    </div>
  )
}

function SessionRow(props: { session: SessionNode; showRepo?: boolean }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  return (
    <div class="gha-row gha-session-row" role="button" tabIndex={0} onClick={() => state.openSession(props.session.id)}>
      <span class={`gha-session-dot gha-session-${props.session.status}`} title={props.session.status} />
      <div class="gha-row-main">
        <div class="gha-row-title">{props.session.title}</div>
        <div class="gha-row-meta">
          <Show when={props.showRepo !== false && props.session.repo}>
            <span>{repoName(props.session.repo!)}</span>
          </Show>
          <Show when={props.session.branch}>
            <span class="gha-mono gha-ellipsis">{props.session.branch}</span>
          </Show>
          <Show when={props.session.worktree}>
            <Badge tone="worktree">
              <ctx.ui.Icon name="outline-worktree" size="small" /> worktree
            </Badge>
          </Show>
          <span>· {relativeTime(props.session.updatedAt)}</span>
          <Show when={props.session.pull}>
            {(pull) => (
              <span
                class="gha-session-pull"
                role="button"
                tabIndex={0}
                title={`Open pull request #${pull().number}: ${pull().title}`}
                onClick={(event) => {
                  event.stopPropagation()
                  state.openPull(pull(), props.session.id)
                }}
              >
                <ctx.ui.Icon name={pull().isDraft ? ctx.icons.draft : ctx.icons.pull} size="small" />#{pull().number}
                <Chips item={pull()} />
              </span>
            )}
          </Show>
        </div>
      </div>
    </div>
  )
}

function NotificationsDialog(props: { close: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [items, setItems] = createSignal<GitHubNotification[]>()
  const [busy, setBusy] = createSignal(true)
  const [error, setError] = createSignal<string>()

  const load = async () => {
    setBusy(true)
    setError(undefined)
    try {
      setItems((await state.gh().notifications({})).items)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  onMount(() => void load())

  const markAll = async () => {
    try {
      await state.gh().markRead({})
      setItems((value) => value?.map((item) => ({ ...item, unread: false })))
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  return (
    <ui.Dialog
      title="Notifications"
      description="Unread activity from GitHub, newest first."
      size="normal"
      footer={
        <div class="gha-dialog-footer">
          <ui.Button variant="ghost" onClick={props.close}>
            Close
          </ui.Button>
          <span class="gha-spacer" />
          <ui.Button size="small" icon="check" onClick={() => void markAll()} disabled={!items()?.some((item) => item.unread)}>
            Mark all read
          </ui.Button>
        </div>
      }
    >
      <Show when={!busy()} fallback={<div class="gha-empty gha-center"><ui.Loader size="large" /></div>}>
        <Show when={error()}>
          <div class="gha-error">
            <strong>Couldn't load notifications.</strong>
            <span>{error()}</span>
            <ui.Button size="small" onClick={() => void load()}>
              Try again
            </ui.Button>
          </div>
        </Show>
        <Show when={items()} fallback={<div class="gha-empty">No notifications.</div>}>
          <div class="gha-list">
            <For each={items()}>
              {(item) => (
                <div class="gha-row" role="button" tabIndex={0} onClick={() => ctx.system.openExternal(item.url)}>
                  <span class={`gha-session-dot ${item.unread ? "gha-session-running" : "gha-session-idle"}`} />
                  <div class="gha-row-main">
                    <div class="gha-row-title">{item.title}</div>
                    <div class="gha-row-meta">
                      <span>{repoName(item.repo)}</span>
                      <span>· {item.reason.replace(/_/g, " ")}</span>
                      <span>· {relativeTime(item.updatedAt)}</span>
                    </div>
                  </div>
                  <div class="gha-row-actions gha-row-actions-visible">
                    <ui.IconButton icon="square-arrow-top-right" label="Open on GitHub" variant="ghost" size="small" onClick={() => ctx.system.openExternal(item.url)} />
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </ui.Dialog>
  )
}

/** A repository in the Sessions view: its sessions under a row that collapses, with the repository's actions. */
function FolderSection(props: { folder: Folder; onOpen: (repo: RepoEntry) => void }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const id = () => `folder:${props.folder.repo}`
  const collapsed = () => ctx.stores.prefs.value.collapsed.includes(id())
  const toggle = () =>
    ctx.stores.prefs.update((draft) => {
      draft.collapsed = collapsed() ? draft.collapsed.filter((entry) => entry !== id()) : [...draft.collapsed, id()]
      return undefined
    })
  return (
    <section class="gha-section gha-folder">
      <div class="gha-folder-header">
        <button class="gha-folder-toggle" onClick={toggle} aria-expanded={!collapsed()} title={props.folder.repo}>
          <ui.Icon name={collapsed() ? "chevron-right" : "chevron-down"} size="small" />
          <ui.Icon name={props.folder.entry?.isPrivate ? "lock" : "folder"} size="small" />
          <span class="gha-folder-name gha-ellipsis">{repoName(props.folder.repo)}</span>
          <span class="gha-folder-owner gha-ellipsis">{props.folder.repo.split("/")[0]}</span>
          <Show when={props.folder.entry?.pinned}>
            <span class="gha-pin" title="Pinned">
              <ui.Icon name="check" size="small" />
            </span>
          </Show>
        </button>
        <div class="gha-folder-actions">
          <ui.Tooltip value={`New session in ${repoName(props.folder.repo)}`}>
            <ui.IconButton icon="new-session" label="New session" variant="ghost" size="small" onClick={() => newSession(ctx, props.folder.repo)} />
          </ui.Tooltip>
          <Show when={props.folder.entry}>
            {(entry) => (
              <ui.Tooltip value="Pull requests and issues">
                <ui.IconButton icon="review" label="Open repository" variant="ghost" size="small" onClick={() => props.onOpen(entry())} />
              </ui.Tooltip>
            )}
          </Show>
        </div>
      </div>
      <Show when={!collapsed()}>
        <Show when={props.folder.sessions.length > 0} fallback={<div class="gha-empty gha-folder-empty">No sessions yet</div>}>
          <div class="gha-list">
            <For each={props.folder.sessions}>{(session) => <SessionRow session={session} showRepo={false} />}</For>
          </div>
        </Show>
      </Show>
    </section>
  )
}

/** Chats, then sessions under their repository, like the Copilot app's sidebar. */
function SessionsView() {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [filter, setFilter] = createSignal("")
  const [selected, setSelected] = createSignal<RepoEntry>()
  const [more, setMore] = createSignal(remembered("gha.hub.more") === "open")

  onMount(() => {
    void state.loadSessions()
    if (!state.repositories() || Date.now() - state.repositories()!.fetchedAt > 60_000) void state.loadRepositories()
    if (!state.inbox()) void state.loadInbox()
  })

  const tree = createMemo(() =>
    sessionTree({
      sessions: state.sessions(),
      repos: state.repositories()?.repos ?? [],
      pulls: state.inbox()?.pulls ?? [],
      filter: filter(),
    }),
  )
  const showMore = () => more() || !!filter().trim()
  const empty = () => !tree().chats.length && !tree().folders.length && !tree().more.length && !state.repoResults()

  return (
    <Show when={!selected()} fallback={<RepoDetail repo={selected()!} onBack={() => setSelected(undefined)} onOpen={setSelected} />}>
      <div class="gha-hub-search">
        <ui.Icon name="magnifying-glass" size="small" />
        <input
          class="gha-search-input"
          type="search"
          placeholder="Filter sessions and repositories, or press Enter to search GitHub"
          value={filter()}
          onInput={(event) => {
            setFilter(event.currentTarget.value)
            if (!event.currentTarget.value) void state.searchRepositories("")
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") void state.searchRepositories(filter())
            if (event.key === "Escape") {
              setFilter("")
              void state.searchRepositories("")
            }
          }}
        />
        <Show when={state.repoSearching() || state.sessionsLoading()}>
          <ui.Loader size="small" />
        </Show>
      </div>
      <div class="gha-scroll">
        <Show when={state.repositoriesError()}>
          <div class="gha-error">
            <strong>Couldn't load your repositories.</strong>
            <span>{state.repositoriesError()}</span>
            <ui.Button size="small" onClick={() => void state.loadRepositories(true)}>
              Try again
            </ui.Button>
          </div>
        </Show>
        <Show when={state.repoResults()}>
          {(results) => (
            <Show when={results().length > 0} fallback={<div class="gha-empty">{state.repoSearchError() ?? "No repositories found on GitHub."}</div>}>
              <RepoGroup title="On GitHub" repos={results()} onOpen={setSelected} />
            </Show>
          )}
        </Show>
        <Show when={tree().chats.length > 0}>
          <section class="gha-section gha-folder">
            <div class="gha-folder-header gha-folder-header-static">
              <ui.Icon name="comment" size="small" />
              <span class="gha-folder-name">Chats</span>
            </div>
            <div class="gha-list">
              <For each={tree().chats}>{(session) => <SessionRow session={session} />}</For>
            </div>
          </section>
        </Show>
        <For each={tree().folders}>{(entry) => <FolderSection folder={entry} onOpen={setSelected} />}</For>
        <Show when={tree().more.length > 0}>
          <section class="gha-section">
            <button
              class="gha-section-header"
              aria-expanded={showMore()}
              onClick={() => {
                setMore(!more())
                remember("gha.hub.more", more() ? "open" : "closed")
              }}
            >
              <ui.Icon name={showMore() ? "chevron-down" : "chevron-right"} size="small" />
              <span class="gha-section-title">More repositories on this computer</span>
              <span class="gha-count">{tree().more.length}</span>
            </button>
            <Show when={showMore()}>
              <div class="gha-list">
                <For each={tree().more}>
                  {(repo) => <RepoRow repo={repo} onOpen={() => setSelected(repo)} onSession={() => newSession(ctx, repo.repo)} />}
                </For>
              </div>
            </Show>
          </section>
        </Show>
        <Show when={empty()}>
          <div class="gha-empty gha-center">
            {state.repositoriesLoading() || state.sessionsLoading() ? (
              <ui.Loader size="large" />
            ) : filter().trim() ? (
              "Nothing matches. Press Enter to search GitHub."
            ) : (
              "No sessions yet. Start one with New session."
            )}
          </div>
        </Show>
      </div>
    </Show>
  )
}

/** The Pull requests or Issues view: one chip per list, as in the Copilot app, and the chosen list under them. */
function ListsView(props: { kind: "pull" | "issue"; views: readonly ListView[]; onOpen: (item: Item) => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const stored = `gha.hub.${props.kind}.view`
  const [active, setActive] = createSignal(remembered(stored) ?? props.views[0].id)
  const [text, setText] = createSignal("")
  /** A search typed into the box: one more list, next to the fixed ones. */
  const [found, setFound] = createSignal<ListView>()
  const view = () => (active() === "search" && found()) || props.views.find((entry) => entry.id === active()) || props.views[0]
  const search = () => {
    const query = text().trim()
    if (!query) return
    setFound({ id: "search", label: `Search: ${query}`, query: `${props.kind === "pull" ? "is:pr" : "is:issue"} ${query}` })
    setActive("search")
    void state.loadList(props.kind, found()!, true)
  }
  const pick = (id: string) => {
    setActive(id)
    remember(stored, id)
  }
  const key = () => `${props.kind}/${view().id}`
  const items = () => {
    const value = state.lists[key()]
    return value && "items" in value ? value.items : undefined
  }
  const error = () => {
    const value = state.lists[key()]
    return value && "error" in value ? value.error : undefined
  }
  const jobs = () => (props.kind === "pull" ? Object.values(state.jobs).filter((job) => ACTIVE_JOBS.has(job.status)) : [])

  onMount(() => {
    if (!state.inbox()) void state.loadInbox()
    if (props.kind === "pull") void state.loadJobs()
  })

  // Loads the chosen list when it has never loaded, is a minute old, or a change on GitHub marked it stale.
  createEffect(() => {
    const value = state.lists[key()]
    if (!value || Date.now() - value.at > 60_000) void state.loadList(props.kind, view())
  })

  return (
    <>
      <div class="gha-hub-chips" role="tablist">
        <For each={props.views}>
          {(entry) => (
            <button
              class={`gha-hub-chip${entry.id === view().id ? " gha-hub-chip-active" : ""}`}
              role="tab"
              aria-selected={entry.id === view().id}
              onClick={() => pick(entry.id)}
            >
              {entry.label}
            </button>
          )}
        </For>
        <Show when={found()}>
          {(entry) => (
            <button
              class={`gha-hub-chip${view().id === "search" ? " gha-hub-chip-active" : ""}`}
              role="tab"
              aria-selected={view().id === "search"}
              onClick={() => setActive("search")}
            >
              <span class="gha-ellipsis">{entry().label}</span>
            </button>
          )}
        </Show>
        <span class="gha-spacer" />
        <Show when={props.kind === "issue"}>
          <ui.Button size="small" icon="plus-small" onClick={() => newIssue(ctx)}>
            New issue
          </ui.Button>
        </Show>
        <ui.Tooltip value="Refresh this list">
          <ui.IconButton
            icon="refresh"
            label="Refresh"
            variant="ghost"
            size="small"
            busy={state.listLoading(key())}
            onClick={() => void state.loadList(props.kind, view(), true)}
          />
        </ui.Tooltip>
      </div>
      <div class="gha-hub-search">
        <ui.Icon name="magnifying-glass" size="small" />
        <input
          class="gha-search-input"
          type="search"
          placeholder={props.kind === "pull" ? "Search pull requests on GitHub, then press Enter" : "Search issues on GitHub, then press Enter"}
          value={text()}
          onInput={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") search()
            if (event.key === "Escape") {
              setText("")
              setFound(undefined)
              if (active() === "search") pick(props.views[0].id)
            }
          }}
        />
      </div>
      <div class="gha-scroll">
        <Show when={jobs().length > 0}>
          <section class="gha-section">
            <div class="gha-section-header gha-section-header-static">
              <span class="gha-section-title">Agent Merge</span>
              <span class="gha-count">{jobs().length}</span>
            </div>
            <div class="gha-list">
              <For each={jobs()}>{(job) => <JobRow job={job} onOpen={(item) => state.openPull(item)} />}</For>
            </div>
          </section>
        </Show>
        <Show when={error()}>
          <div class="gha-error">
            <strong>Couldn't load "{view().label}".</strong>
            <span>{error()}</span>
            <ui.Button size="small" onClick={() => void state.loadList(props.kind, view(), true)}>
              Try again
            </ui.Button>
          </div>
        </Show>
        <Show when={items()} fallback={<Show when={!error()}>{<div class="gha-empty gha-center"><ui.Loader size="large" /></div>}</Show>}>
          {(list) => (
            <Show
              when={list().length > 0}
              fallback={<div class="gha-empty">{props.kind === "pull" ? "No pull requests here." : "No issues here."}</div>}
            >
              <div class="gha-list">
                <For each={list()}>
                  {(item) => <ItemRow item={item} link={state.inbox()?.links[itemKey(item)]} onOpen={props.onOpen} />}
                </For>
              </div>
            </Show>
          )}
        </Show>
      </div>
    </>
  )
}

/**
 * The GitHub hub: sessions by repository, pull requests and issues, laid out like the GitHub Copilot app's sidebar.
 * It renders in a side panel tab, and in a dialog when no session is open.
 */
export function Hub(props: { onOpen: (item: Item) => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const initial = remembered("gha.hub.view")
  const [view, setView] = createSignal<HubView>(initial === "pulls" || initial === "issues" ? initial : "sessions")
  const [status, setStatus] = createSignal<GhStatus>()

  const check = () =>
    state
      .gh()
      .status({})
      .then(setStatus)
      .catch((error) => setStatus({ ok: false, error: errorMessage(error) }))

  onMount(() => void check())

  const pickRepo = async () => {
    if (!state.repositories()) await state.loadRepositories()
    const repos = state.repositories()?.repos ?? []
    const picked = await ctx.dialogs.select<RepoEntry>({
      title: "New session",
      placeholder: "Choose a repository",
      options: repos.map((repo) => ({
        title: repo.repo,
        description: repo.local ? repo.local.directory : "not cloned yet",
        value: repo,
      })),
    })
    if (picked) newSession(ctx, picked.repo)
  }

  const reviews = () => state.inbox()?.reviewRequests.length ?? 0

  return (
    <div class="gha-hub">
      <header class="gha-hub-header">
        <ui.Icon name="github" />
        <div class="gha-hub-heading">
          <span class="gha-hub-title">GitHub</span>
          <Show when={status()?.user ?? state.repositories()?.viewer}>{(user) => <span class="gha-hub-subtitle">@{user()}</span>}</Show>
        </div>
        <span class="gha-spacer" />
        <ui.Button size="small" variant="contrast" icon="new-session" onClick={() => void pickRepo()}>
          New session
        </ui.Button>
        <ui.Tooltip value="Notifications">
          <ui.IconButton
            icon="notifications"
            label="Notifications"
            variant="ghost"
            size="small"
            onClick={() => ctx.dialogs.open((dialog) => <NotificationsDialog close={dialog.close} />)}
          />
        </ui.Tooltip>
        <ui.Tooltip value="Refresh">
          <ui.IconButton
            icon="refresh"
            label="Refresh"
            variant="ghost"
            size="small"
            busy={state.inboxLoading() || state.repositoriesLoading()}
            onClick={() => {
              void check()
              void state.loadInbox(true)
              void state.loadRepositories(true)
              void state.loadSessions(true)
              void state.loadJobs()
            }}
          />
        </ui.Tooltip>
      </header>

      <div class="gha-hub-tabs" role="tablist">
        <For each={["sessions", "pulls", "issues"] as HubView[]}>
          {(value) => (
            <button
              class={`gha-hub-tab${view() === value ? " gha-hub-tab-active" : ""}`}
              role="tab"
              aria-selected={view() === value}
              onClick={() => {
                setView(value)
                remember("gha.hub.view", value)
              }}
            >
              <span>{VIEW_LABELS[value]}</span>
              <Show when={value === "pulls" && reviews() > 0}>
                <span class="gha-count" title={`${reviews()} waiting for your review`}>
                  {reviews()}
                </span>
              </Show>
            </button>
          )}
        </For>
      </div>

      <div class="gha-hub-body">
        <Show
          when={status()?.ok !== false}
          fallback={
            <div class="gha-error">
              <strong>The GitHub CLI isn't ready.</strong>
              <span>{status()?.error}</span>
              <span>
                Install it from cli.github.com and run <code>gh auth login</code> in a terminal, then try again.
              </span>
              <ui.Button size="small" onClick={() => void check()}>
                Try again
              </ui.Button>
            </div>
          }
        >
          <Switch>
            <Match when={view() === "sessions"}>
              <SessionsView />
            </Match>
            <Match when={view() === "pulls"}>
              <ListsView kind="pull" views={PULL_VIEWS} onOpen={props.onOpen} />
            </Match>
            <Match when={view() === "issues"}>
              <ListsView kind="issue" views={ISSUE_VIEWS} onOpen={props.onOpen} />
            </Match>
          </Switch>
        </Show>
      </div>
    </div>
  )
}
