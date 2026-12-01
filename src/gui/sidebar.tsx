import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
import { usePanel, usePlugin, type PanelFrame } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { BranchPull, RepoEntry, SessionEntry } from "../shared/types"
import { checkGlyph, checkLabel, relativeTime, repoName } from "../shared/format"
import type { definition } from "./definition"
import { addRepos, listRepo, newChat, newSession, pickNewSession } from "./actions"
import { sessionState, sessionTree, type Folder, type LiveSession, type SessionNode, type SessionState } from "./model"
import { HOME, type Route } from "./nav"
import { remember } from "./remember"
import { SERVER, useState, type Ctx } from "./state"

/**
 * Where the host shows this render: the side region or a narrow screen, with the inner sidebar every side panel
 * shares. Undefined in the dialog shown when no session is open, which is not a panel render.
 */
export function useFrame(): PanelFrame | undefined {
  try {
    return usePanel()
  } catch {
    return undefined
  }
}

/** The session list is beside the page: the panel is in the side region, with the inner sidebar open. */
export function besideSessions(frame: PanelFrame | undefined) {
  return frame?.placement() === "side" && frame.sidebar.opened()
}

/** The edge the inner sidebar sits on. OpenCode 2.4.3 lets the user choose; before it, it is the start. */
export function sidebarEdge(frame: PanelFrame | undefined): "start" | "end" {
  const sidebar = frame?.sidebar as { side?: () => "start" | "end" } | undefined
  return sidebar?.side?.() === "end" ? "end" : "start"
}

/**
 * In the side region, the button that shows the session list beside the page, or hides it. It sits in the page's
 * header while the list is hidden, and in the list's header while it shows.
 */
export function SessionsToggle(props: { in: "page" | "list" }) {
  const ctx = usePlugin<typeof definition>()
  const frame = useFrame()
  const shown = () => besideSessions(frame)
  const label = () => (shown() ? "Hide sessions" : "Show sessions")
  return (
    <Show when={frame?.placement() === "side" && shown() === (props.in === "list")}>
      <ctx.ui.Tooltip value={label()}>
        <ctx.ui.IconButton icon={shown() ? "sidebar-active" : "sidebar"} label={label()} variant="ghost" size="small" onClick={() => frame?.sidebar.toggle()} />
      </ctx.ui.Tooltip>
    </Show>
  )
}

/** What the app's synced data says about each session now. Before the app mounts, and in the dialog, it knows nothing. */
export function useLive() {
  const ctx = usePlugin<typeof definition>()
  return (id: string): LiveSession => {
    const current = ctx.sessions.current()?.id === id
    const synced = ctx.servers?.get(SERVER)?.data
    if (!synced) return { current }
    try {
      return {
        current,
        running: synced.session.status(id) === "running",
        approval: synced.session.permission.sessions().includes(id),
        question: synced.session.form.sessions().includes(id),
      }
    } catch {
      return { current }
    }
  }
}

const STATE_LABELS: Record<SessionState, string> = {
  approval: "Needs your approval",
  question: "Asked you a question",
  working: "Working",
  failed: "Failed",
  unread: "Finished while you were away",
  idle: "Idle",
}

const STATE_MARKS: Partial<Record<SessionState, string>> = { approval: "!", question: "?", failed: "×" }

/** What a session's agent is doing, as a mark the eye finds in a list, named for screen readers and on hover. */
export function StateGlyph(props: { state: SessionState }) {
  return (
    <span class={`gha-state gha-state-${props.state}`} role="img" title={STATE_LABELS[props.state]} aria-label={STATE_LABELS[props.state]}>
      {STATE_MARKS[props.state] ?? ""}
    </span>
  )
}

/** The pull request of a session's branch: its number, state and checks. */
function PullChip(props: { pull: BranchPull; onOpen: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const tone = () => (props.pull.state === "OPEN" ? (props.pull.isDraft ? "draft" : "open") : props.pull.state === "MERGED" ? "merged" : "closed")
  const icon = () => (tone() === "merged" ? ctx.icons.merged : tone() === "closed" ? ctx.icons.closed : tone() === "draft" ? ctx.icons.draft : ctx.icons.pull)
  const title = () =>
    `Pull request #${props.pull.number} is ${tone() === "draft" ? "a draft" : tone()}.${props.pull.checks === "none" ? "" : ` ${checkLabel(props.pull.checks)}.`}`
  const open = (event: Event) => {
    event.stopPropagation()
    props.onOpen()
  }
  return (
    <span class={`gha-pull-chip gha-pull-${tone()}`} role="button" tabIndex={0} title={title()} onClick={open} onKeyDown={(event) => event.key === "Enter" && open(event)}>
      <ctx.ui.Icon name={icon()} size="small" />
      <span>#{props.pull.number}</span>
      <Show when={tone() === "open" || tone() === "draft"}>
        <Show when={props.pull.checks !== "none"}>
          <span class={`gha-pull-checks gha-check-${props.pull.checks}`}>{checkGlyph(props.pull.checks)}</span>
        </Show>
      </Show>
    </span>
  )
}

/** Archives a session, or restores it with `archived` false. Nothing is deleted, and the toast's Undo takes it back. */
export async function archiveSession(ctx: Ctx, session: Pick<SessionEntry, "id" | "title">, archived = true) {
  const state = useState()
  try {
    await state.gh().archiveSession({ sessionID: session.id, archived })
  } catch (error) {
    ctx.toast.show({ variant: "error", title: `Couldn't ${archived ? "archive" : "restore"} “${session.title}”`, description: errorMessage(error) })
    return false
  }
  void state.loadSessions(true)
  ctx.toast.show(
    archived
      ? {
          variant: "success",
          title: `Archived “${session.title}”`,
          description: "It is under Archived sessions until you restore it.",
          actions: [{ label: "Undo", run: () => void archiveSession(ctx, session, false) }],
        }
      : { variant: "success", title: `Restored “${session.title}”` },
  )
  return true
}

/** A session: what its agent is doing, its title and branch, and its pull request. It opens the session. */
export function SessionRow(props: { session: SessionNode; showRepo?: boolean }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const live = useLive()
  const current = () => ctx.sessions.current()?.id === props.session.id
  const open = () => state.openSession(props.session.id)
  /** The pull request opens in its own session's panel, which comes on screen. */
  const openPull = (pull: BranchPull) => {
    if (current()) return state.openPull(pull)
    const route: Route = { page: "pull", repo: pull.repo, number: pull.number }
    state.goIn(props.session.id, route)
    state.openSession(props.session.id)
  }
  return (
    <div
      class={`gha-row gha-session-row${current() ? " gha-row-current" : ""}`}
      role="button"
      tabIndex={0}
      aria-current={current() ? "true" : undefined}
      onClick={open}
      onKeyDown={(event) => event.key === "Enter" && event.target === event.currentTarget && open()}
    >
      <StateGlyph state={sessionState(props.session, live(props.session.id))} />
      <div class="gha-row-main">
        <div class="gha-row-title">{props.session.title}</div>
        <div class="gha-row-meta">
          <Show when={props.showRepo !== false && props.session.repo}>
            <span>{repoName(props.session.repo!)}</span>
          </Show>
          <Show when={props.session.branch}>
            <span class="gha-session-branch" title={props.session.worktree ? "In a worktree of its own" : undefined}>
              <Show when={props.session.worktree}>
                <ctx.ui.Icon name="outline-worktree" size="small" />
              </Show>
              <span class="gha-mono gha-ellipsis">{props.session.branch}</span>
            </span>
          </Show>
          <span>{relativeTime(props.session.updatedAt)}</span>
        </div>
      </div>
      <Show when={props.session.pull}>{(pull) => <PullChip pull={pull()} onOpen={() => openPull(pull())} />}</Show>
      <div class="gha-row-actions" onClick={(event) => event.stopPropagation()}>
        <ctx.ui.Tooltip value="Archive">
          <ctx.ui.IconButton icon="archive" label="Archive" variant="ghost" size="small" onClick={() => void archiveSession(ctx, props.session)} />
        </ctx.ui.Tooltip>
      </div>
    </div>
  )
}

/** A repository in the list, with its sessions under a header that folds them away. */
function FolderSection(props: { folder: Folder }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const repo = () => props.folder.repo
  const id = () => `folder:${repo()}`
  const collapsed = () => ctx.stores.prefs.value.collapsed.includes(id())
  const toggle = () =>
    ctx.stores.prefs.update((draft) => {
      draft.collapsed = collapsed() ? draft.collapsed.filter((entry) => entry !== id()) : [...draft.collapsed, id()]
      return undefined
    })
  const menu = () => [
    { label: "Open repository", icon: "folder" as const, onSelect: () => state.open({ page: "repo", repo: repo() }) },
    { label: "New session", icon: "new-session" as const, onSelect: () => newSession(ctx, repo()) },
    { type: "separator" as const },
    { label: "Remove from the list", icon: "minus" as const, onSelect: () => void listRepo(ctx, repo(), false) },
    {
      label: "Open on GitHub",
      icon: "square-arrow-top-right" as const,
      onSelect: () => ctx.system.openExternal(props.folder.entry?.url ?? `https://github.com/${repo()}`),
    },
    { label: "Copy repository name", icon: "copy" as const, onSelect: () => void ctx.system.copy(repo()) },
    ...(props.folder.entry?.local
      ? [{ label: "Copy checkout path", icon: "copy" as const, onSelect: () => void ctx.system.copy(props.folder.entry!.local!.directory) }]
      : []),
  ]
  return (
    <section class="gha-section gha-folder">
      <div class="gha-folder-header">
        <button class="gha-folder-toggle" onClick={toggle} aria-expanded={!collapsed()} title={repo()}>
          <ui.Icon name={collapsed() ? "chevron-right" : "chevron-down"} size="small" />
          <ui.Icon name={props.folder.entry?.isPrivate ? "lock" : "folder"} size="small" />
          <span class="gha-folder-name gha-ellipsis">{repoName(repo())}</span>
          <span class="gha-folder-owner gha-ellipsis">{repo().split("/")[0]}</span>
        </button>
        <div class="gha-folder-actions">
          <ui.Tooltip value={`New session in ${repoName(repo())}`}>
            <ui.IconButton icon="new-session" label="New session" variant="ghost" size="small" onClick={() => newSession(ctx, repo())} />
          </ui.Tooltip>
          <ui.Menu label={`Actions for ${repo()}`} trigger="icon" icon="outline-dots" placement="bottom-end" items={menu()} />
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

/** Archived sessions, newest first, each with Restore. */
function ArchivedList() {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [sessions, setSessions] = createSignal<SessionEntry[]>()
  const [error, setError] = createSignal<string>()
  const load = async () => {
    setError(undefined)
    try {
      setSessions((await state.gh().sessions({ archived: true })).sessions)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }
  const restore = async (session: SessionEntry) => {
    if (await archiveSession(ctx, session, false)) setSessions((list) => list?.filter((entry) => entry.id !== session.id))
  }
  onMount(() => void load())
  return (
    <section class="gha-section">
      <div class="gha-section-header gha-section-header-static">
        <span class="gha-section-title">Archived sessions</span>
        <Show when={sessions()}>{(list) => <span class="gha-count">{list().length}</span>}</Show>
      </div>
      <Show when={error()}>
        <div class="gha-error">
          <strong>Couldn't load archived sessions.</strong>
          <span>{error()}</span>
          <ui.Button size="small" onClick={() => void load()}>
            Try again
          </ui.Button>
        </div>
      </Show>
      <Show when={sessions()} fallback={<Show when={!error()}>{<div class="gha-empty gha-center"><ui.Loader size="large" /></div>}</Show>}>
        {(list) => (
          <Show when={list().length > 0} fallback={<div class="gha-empty">No archived sessions.</div>}>
            <div class="gha-list">
              <For each={[...list()].sort((a, b) => b.updatedAt - a.updatedAt)}>
                {(session) => (
                  <div class="gha-row gha-row-static gha-archived-row">
                    <span class="gha-item-icon">
                      <ui.Icon name="archive" size="small" />
                    </span>
                    <div class="gha-row-main">
                      <div class="gha-row-title">{session.title}</div>
                      <div class="gha-row-meta">
                        <span>{session.repo ? repoName(session.repo) : "Chat"}</span>
                        <Show when={session.branch}>
                          <span class="gha-mono gha-ellipsis">{session.branch}</span>
                        </Show>
                        <span>{relativeTime(session.updatedAt)}</span>
                      </div>
                    </div>
                    <ui.Button size="small" variant="ghost" icon="outline-undo" onClick={() => void restore(session)}>
                      Restore
                    </ui.Button>
                  </div>
                )}
              </For>
            </div>
          </Show>
        )}
      </Show>
    </section>
  )
}

/**
 * The sessions, as in the Copilot app's sidebar: chats, then each repository in the list with its sessions, each
 * showing what its agent is doing and its pull request. Beside the page it has a header of its own and links to the
 * lists of pull requests and issues; in the home page's Sessions tab, which has those, it has neither.
 */
export function Sidebar(props: { beside?: boolean }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [archived, setArchived] = createSignal(false)
  const filter = () => state.hub.filter

  onMount(() => {
    void state.loadSessions()
    if (!state.repositories() || Date.now() - state.repositories()!.fetchedAt > 60_000) void state.loadRepositories()
    if (!state.inbox()) void state.loadInbox()
  })

  // A session that starts, stops, asks or comes on screen changes what the server knows of it, such as when it was
  // last looked at: the list asks again shortly after. Pull requests change on GitHub, so they are asked for each minute.
  let soon: ReturnType<typeof setTimeout> | undefined
  const reload = () => {
    clearTimeout(soon)
    soon = setTimeout(() => void state.loadSessions(true), 1_500)
  }
  const activity = () => {
    const synced = ctx.servers?.get(SERVER)?.data
    try {
      return synced ? [synced.session.active(), synced.session.permission.sessions(), synced.session.form.sessions()].map((ids) => ids.join()).join("|") : ""
    } catch {
      return ""
    }
  }
  createEffect(on(activity, reload, { defer: true }))
  createEffect(on(() => ctx.sessions.current()?.id, reload, { defer: true }))
  const minute = setInterval(() => void state.loadBranchPulls(), 60_000)
  onCleanup(() => {
    clearTimeout(soon)
    clearInterval(minute)
  })

  const tree = createMemo(() =>
    sessionTree({
      sessions: state.sessions(),
      repos: state.repositories()?.repos ?? [],
      added: state.settings()?.pinned,
      removed: state.settings()?.removed,
      pulls: state.branchPulls(),
      current: ctx.sessions.current()?.id,
      filter: filter(),
    }),
  )
  const empty = () => !tree().chats.length && !tree().folders.length

  const reviews = () => state.inbox()?.reviewRequests.length ?? 0
  const listShown = (view: "pulls" | "issues") => state.nav.route().page === "home" && (state.hub.view === "sessions" ? "pulls" : state.hub.view) === view
  const showList = (view: "pulls" | "issues") => {
    state.setHub("view", view)
    remember("gha.hub.view", view)
    state.nav.go(HOME)
  }

  return (
    <div class={`gha-sidebar${props.beside ? " gha-sidebar-beside" : ""}`}>
      <Show when={props.beside}>
        <header class="gha-sidebar-header">
          <SessionsToggle in="list" />
          <span class="gha-sidebar-title">Sessions</span>
          <span class="gha-spacer" />
          <ui.Tooltip value="New chat, in no repository">
            <ui.IconButton icon="comment" label="New chat" variant="ghost" size="small" onClick={() => void newChat(ctx)} />
          </ui.Tooltip>
          <ui.Tooltip value="New session">
            <ui.IconButton icon="new-session" label="New session" variant="ghost" size="small" onClick={() => void pickNewSession(ctx)} />
          </ui.Tooltip>
        </header>
      </Show>
      <div class="gha-sidebar-tools">
        <div class="gha-hub-search">
          <ui.Icon name="magnifying-glass" size="small" />
          <input
            class="gha-search-input"
            type="search"
            aria-label="Filter sessions"
            placeholder="Filter sessions"
            value={filter()}
            onInput={(event) => state.setHub("filter", event.currentTarget.value)}
            onKeyDown={(event) => event.key === "Escape" && state.setHub("filter", "")}
          />
          <Show when={state.sessionsLoading()}>
            <ui.Loader size="small" />
          </Show>
        </div>
        <ui.Tooltip value="Add repository">
          <ui.IconButton icon="folder-add-left" label="Add repository" variant="ghost" size="small" onClick={() => addRepository(ctx)} />
        </ui.Tooltip>
        <ui.Tooltip value={archived() ? "Back to sessions" : "Archived sessions"}>
          <ui.IconButton
            icon={archived() ? "arrow-left" : "archive"}
            label={archived() ? "Back to sessions" : "Archived sessions"}
            variant="ghost"
            size="small"
            onClick={() => setArchived(!archived())}
          />
        </ui.Tooltip>
      </div>
      <div class="gha-scroll">
        <Show when={!archived()} fallback={<ArchivedList />}>
          <Show when={props.beside}>
            <nav class="gha-sidebar-nav" aria-label="Lists">
              <button class={`gha-sidebar-link${listShown("pulls") ? " gha-sidebar-link-active" : ""}`} onClick={() => showList("pulls")}>
                <ui.Icon name={ctx.icons.pull} size="small" />
                <span>Pull requests</span>
                <Show when={reviews() > 0}>
                  <span class="gha-count" title={`${reviews()} waiting for your review`}>
                    {reviews()}
                  </span>
                </Show>
              </button>
              <button class={`gha-sidebar-link${listShown("issues") ? " gha-sidebar-link-active" : ""}`} onClick={() => showList("issues")}>
                <ui.Icon name={ctx.icons.issue} size="small" />
                <span>Issues</span>
              </button>
            </nav>
          </Show>
          <Show when={state.repositoriesError()}>
            <div class="gha-error">
              <strong>Couldn't load your repositories.</strong>
              <span>{state.repositoriesError()}</span>
              <ui.Button size="small" onClick={() => void state.loadRepositories(true)}>
                Try again
              </ui.Button>
            </div>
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
          <For each={tree().folders}>{(folder) => <FolderSection folder={folder} />}</For>
          <Show when={empty()}>
            <div class="gha-empty gha-center">
              {state.repositoriesLoading() || state.sessionsLoading() ? (
                <ui.Loader size="large" />
              ) : filter().trim() ? (
                `Nothing matches “${filter().trim()}”.`
              ) : (
                "No sessions yet. Start one with New session, or add a repository."
              )}
            </div>
          </Show>
          <div class="gha-sidebar-footer">
            <ui.Button size="small" variant="ghost" icon="folder-add-left" onClick={() => addRepository(ctx)}>
              Add repository
            </ui.Button>
          </div>
        </Show>
      </div>
    </div>
  )
}

/**
 * Asks which repositories to add to the list: a checklist of the ones found on disk and on GitHub, added together,
 * and a folder on this computer, added at once.
 */
export function addRepository(ctx: Ctx) {
  ctx.dialogs.open((dialog) => <AddRepositoryDialog close={dialog.close} />)
}

function AddRepositoryDialog(props: { close: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [text, setText] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  /** The repositories ticked, in the order they were ticked. A filter that hides one leaves it ticked. */
  const [ticked, setTicked] = createSignal<string[]>([])
  const toggle = (repo: string) => setTicked((list) => (list.includes(repo) ? list.filter((name) => name !== repo) : [...list, repo]))
  const label = () => {
    const count = ticked().length
    return count === 0 ? "Add repositories" : count === 1 ? "Add 1 repository" : `Add ${count} repositories`
  }

  onMount(() => {
    if (!state.repositories()) void state.loadRepositories()
    void state.searchRepositories("")
  })

  const available = createMemo(
    () =>
      sessionTree({
        sessions: state.sessions(),
        repos: state.repositories()?.repos ?? [],
        added: state.settings()?.pinned,
        removed: state.settings()?.removed,
        filter: text(),
      }).available,
  )
  const cloned = () => available().filter((entry) => entry.local)
  const remote = () => available().filter((entry) => !entry.local)
  /** What a search of GitHub found that is neither in the list nor offered already. */
  const found = () => state.repoResults()?.filter((entry) => !state.inList(entry.repo) && !available().some((offered) => offered.repo === entry.repo)) ?? []

  /** Adds every ticked repository in one go. When that fails, the dialog stays open with the ticks as they were. */
  const add = async () => {
    setBusy(true)
    const added = await addRepos(ctx, ticked())
    setBusy(false)
    if (added) props.close()
  }

  const pick = async () => {
    setError(undefined)
    const [directory] = (await ctx.desktop?.pick({ directory: true, title: "Choose a repository's folder" })) ?? []
    if (!directory) return
    setBusy(true)
    try {
      const added = await state.gh().addFolder({ directory })
      void state.loadSettings()
      void state.loadRepositories(true)
      // The folder's repository is in the list now; the rest of the checklist stays as it was.
      setTicked((list) => list.filter((name) => name !== added.repo))
      ctx.toast.show({ variant: "success", title: `Added ${added.repo} to the list`, description: added.directory })
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  const Group = (group: { title: string; repos: RepoEntry[] }) => (
    <Show when={group.repos.length > 0}>
      <section class="gha-section">
        <div class="gha-section-header gha-section-header-static">
          <span class="gha-section-title">{group.title}</span>
          <span class="gha-count">{group.repos.length}</span>
        </div>
        <div class="gha-list">
          <For each={group.repos}>
            {(entry) => (
              <label class={`gha-row gha-add-row${ticked().includes(entry.repo) ? " gha-add-row-ticked" : ""}`}>
                <input
                  class="gha-add-check"
                  type="checkbox"
                  aria-label={entry.repo}
                  checked={ticked().includes(entry.repo)}
                  disabled={busy()}
                  onChange={() => toggle(entry.repo)}
                />
                <span class="gha-item-icon">
                  <ui.Icon name={entry.isPrivate ? "lock" : entry.isFork ? "fork" : "folder"} size="small" />
                </span>
                <div class="gha-row-main">
                  <div class="gha-row-title">{entry.repo}</div>
                  <div class="gha-row-meta">
                    <span class="gha-ellipsis">{entry.local ? entry.local.directory : "Not cloned on this computer"}</span>
                  </div>
                </div>
              </label>
            )}
          </For>
        </div>
      </section>
    </Show>
  )

  return (
    <ui.Dialog
      title="Add a repository"
      description="Tick the repositories to show in the session list, then add them together. Adding changes nothing on disk or on GitHub."
      size="fit"
      footer={
        <div class="gha-dialog-footer">
          <span class="gha-spacer" />
          <ui.Button variant="ghost" onClick={props.close}>
            Close
          </ui.Button>
          <ui.Button variant="contrast" icon="check" disabled={!ticked().length || busy()} busy={busy()} onClick={() => void add()}>
            {label()}
          </ui.Button>
        </div>
      }
    >
      <div class="gha-add-repo">
        <Show when={ctx.desktop}>
          <div class="gha-add-folder">
            <ui.Button icon="folder" disabled={busy()} onClick={() => void pick()}>
              Choose a folder…
            </ui.Button>
            <span class="gha-muted">A folder you choose is added at once.</span>
          </div>
        </Show>
        <Show when={error()}>
          <div class="gha-error">
            <span>{error()}</span>
          </div>
        </Show>
        <div class="gha-hub-search">
          <ui.Icon name="magnifying-glass" size="small" />
          <input
            class="gha-search-input"
            type="search"
            aria-label="Filter repositories"
            placeholder="Filter, or press Enter to search GitHub"
            value={text()}
            onInput={(event) => setText(event.currentTarget.value)}
            onKeyDown={(event) => event.key === "Enter" && void state.searchRepositories(text())}
          />
          <Show when={state.repoSearching() || state.repositoriesLoading()}>
            <ui.Loader size="small" />
          </Show>
        </div>
        <div class="gha-add-repo-list">
          <Group title="On this computer" repos={cloned()} />
          <Group title="On GitHub" repos={remote()} />
          <Group title="Found on GitHub" repos={found()} />
          <Show when={state.repoSearchError()}>
            <div class="gha-empty">{state.repoSearchError()}</div>
          </Show>
          <Show when={!available().length && !found().length && !state.repositoriesLoading() && !state.repoSearching()}>
            <div class="gha-empty">
              {text().trim() ? "Nothing here matches. Press Enter to search GitHub." : "Every repository found on this computer and on GitHub is in the list."}
            </div>
          </Show>
        </div>
      </div>
    </ui.Dialog>
  )
}
