import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, type JSX } from "solid-js"
import { usePanel, usePlugin, type IconName, type PanelFrame } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { BranchPull, RepoEntry, SessionEntry } from "../shared/types"
import { checkGlyph, checkLabel, relativeTime, repoName } from "../shared/format"
import { Button } from "./button"
import type { definition } from "./definition"
import { addRepos, listRepo, newChat, newSession, pickNewSession } from "./actions"
import {
  countBackground,
  sessionState,
  sessionTree,
  stateLabel,
  stateWords,
  type Background,
  type Folder,
  type LiveSession,
  type SessionNode,
  type SessionState,
} from "./model"
import { Name } from "./name"
import { HOME, type Route } from "./nav"
import { remember } from "./remember"
import { SERVER, useState, type Ctx } from "./state"
import { bounce } from "./bounce"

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

/**
 * What the app's synced data says about each session now. Before the app mounts, and in the dialog, it knows only
 * the session on screen.
 *
 * OpenCode ends an agent's run, and calls its session idle, while a shell or a subagent the agent started goes on in
 * the background. That work is the session's running jobs. For the session on screen it is the list the host shows
 * above the composer, when that has entries, so the row and that list never disagree.
 */
export function useLive() {
  const ctx = usePlugin<typeof definition>()
  return (id: string): LiveSession => {
    const mounted = ctx.sessions.current()
    const current = mounted?.id === id
    const shown = current ? countBackground((mounted?.background ?? []).map((task) => ({ kind: task.type }))) : undefined
    const synced = ctx.servers?.get(SERVER)?.data
    if (!synced) return { current, background: shown }
    const jobs = () => {
      try {
        return countBackground(synced.job.list(id))
      } catch {
        return undefined
      }
    }
    try {
      return {
        current,
        running: synced.session.status(id) === "running",
        approval: synced.session.permission.sessions().includes(id),
        question: synced.session.form.sessions().includes(id),
        background: shown ?? jobs(),
      }
    } catch {
      return { current, background: shown }
    }
  }
}

/** The states whose mark is a character. The rest are drawn: a ring, an arc, a dot, a square, a tick. */
const STATE_MARKS: Partial<Record<SessionState, string>> = { approval: "!", question: "?", failed: "×" }

/**
 * What a session's agent is doing, as a mark the eye finds in a list, named for screen readers and on hover. Each
 * state has a shape of its own, and only what is happening now or waiting for you moves.
 */
export function StateGlyph(props: { state: SessionState; background?: Background }) {
  const label = () => stateLabel(props.state, props.background)
  return (
    <span class={`gha-state gha-state-${props.state}`} role="img" title={label()} aria-label={label()}>
      {STATE_MARKS[props.state] ?? ""}
    </span>
  )
}

/**
 * The pull request of a session's branch: its number, and in words where it stands. A merged, closed or draft pull
 * request says so; an open one says how its checks are doing, or "Open" when it has none.
 */
function PullChip(props: { pull: BranchPull; branch?: string; onOpen: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const tone = () => (props.pull.state === "OPEN" ? (props.pull.isDraft ? "draft" : "open") : props.pull.state === "MERGED" ? "merged" : "closed")
  const icon = () => (tone() === "merged" ? ctx.icons.merged : tone() === "closed" ? ctx.icons.closed : tone() === "draft" ? ctx.icons.draft : ctx.icons.pull)
  /** Checks matter while the pull request can still change. */
  const checked = () => (tone() === "open" || tone() === "draft") && props.pull.checks !== "none"
  const word = () => (tone() === "merged" ? "Merged" : tone() === "closed" ? "Closed" : tone() === "draft" ? "Draft" : checked() ? undefined : "Open")
  const title = () =>
    `Pull request #${props.pull.number} is ${tone() === "draft" ? "a draft" : tone()}.${props.pull.checks === "none" ? "" : ` ${checkLabel(props.pull.checks)}.`}${props.branch ? ` Branch ${props.branch}.` : ""}`
  const open = (event: Event) => {
    event.stopPropagation()
    props.onOpen()
  }
  return (
    <span class={`gha-pull-chip gha-pull-${tone()}`} role="button" tabIndex={0} title={title()} onClick={open} onKeyDown={(event) => event.key === "Enter" && open(event)}>
      <ctx.ui.Icon name={icon()} size="small" />
      <span>#{props.pull.number}</span>
      <Show when={word()}>
        {" "}
        <span class="gha-pull-word">{word()}</span>
      </Show>
      <Show when={checked()}>
        {" "}
        <span class={`gha-pull-checks gha-check-${props.pull.checks}`}>
          {/* Checks that are still running are the one thing in a chip that moves. */}
          <span class={`gha-pull-check-glyph gha-check-${props.pull.checks}${props.pull.checks === "pending" ? " gha-pulse" : ""}`}>
            {checkGlyph(props.pull.checks)}
          </span>
          <Show when={tone() === "open"}>
            {" "}
            <span class="gha-pull-check-label">{checkLabel(props.pull.checks)}</span>
          </Show>
        </span>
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

/**
 * A session: what its agent is doing, as a mark and in words, its title and branch, and its pull request. It opens
 * the session.
 */
export function SessionRow(props: { session: SessionNode; showRepo?: boolean }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const live = useLive()
  const facts = createMemo(() => live(props.session.id))
  const doing = () => sessionState(props.session, facts())
  const current = () => ctx.sessions.current()?.id === props.session.id
  const open = () => state.openSession(props.session.id)
  /** The chat that started this session, while it is in the list. */
  const chat = () => (props.session.from ? state.sessions().find((entry) => entry.id === props.session.from) : undefined)
  /** The sessions this chat started that are in the list, newest first. */
  const started = () => state.sessions().filter((entry) => entry.from === props.session.id)
  const go = (event: MouseEvent, sessionID: string) => {
    event.stopPropagation()
    state.openSession(sessionID)
  }
  /** The pull request opens in its own session's panel, which comes on screen. */
  const openPull = (pull: BranchPull) => {
    if (current()) return state.openPull(pull)
    const route: Route = { page: "pull", repo: pull.repo, number: pull.number }
    state.goIn(props.session.id, route)
    state.openSession(props.session.id)
  }
  return (
    <div
      class={`gha-row gha-session-row${current() ? " gha-row-current" : ""}${doing() === "unread" ? " gha-row-unread" : ""}`}
      role="button"
      tabIndex={0}
      aria-current={current() ? "true" : undefined}
      onClick={open}
      onKeyDown={(event) => event.key === "Enter" && event.target === event.currentTarget && open()}
    >
      <StateGlyph state={doing()} background={facts().background} />
      <div class="gha-row-main">
        <div class="gha-session-line">
          <Name>{props.session.title}</Name>
          <span class="gha-session-time">{relativeTime(props.session.updatedAt)}</span>
        </div>
        {/* One quiet line, whatever the width. A pull request stands for its branch, whose name is then in its tooltip; a
            branch alone gives way in a narrow list, and shows in full on hover. */}
        <Show when={stateWords(doing(), facts().background) || (props.showRepo !== false && props.session.repo) || props.session.branch || props.session.pull}>
          <div class="gha-row-meta gha-session-meta">
            <Show when={stateWords(doing(), facts().background)}>
              {(words) => <span class={`gha-state-words gha-state-words-${doing()}`}>{words()}</span>}
            </Show>
            <Show when={props.showRepo !== false && props.session.repo}>
              <span>{repoName(props.session.repo!)}</span>
            </Show>
            <Show when={props.session.pull} fallback={
              <Show when={props.session.branch}>
                <span class="gha-session-branch" title={`${props.session.branch}${props.session.worktree ? ", in a worktree of its own" : ""}`}>
                  <span class="gha-ellipsis">{props.session.branch}</span>
                </span>
              </Show>
            }>
              {(pull) => <PullChip pull={pull()} branch={props.session.branch} onOpen={() => openPull(pull())} />}
            </Show>
          </div>
        </Show>
        <Show when={chat() || started().length > 0}>
          <div class="gha-row-meta gha-session-chips">
            <Show when={chat()}>
              {(origin) => (
                <button class="gha-chip gha-chip-link gha-chip-origin" title={`Started from the chat “${origin().title}”`} onClick={(event) => go(event, origin().id)}>
                  <ctx.ui.Icon name="comment" size="small" />
                  chat
                </button>
              )}
            </Show>
            <For each={started().slice(0, 2)}>
              {(session) => (
                <button
                  class="gha-chip gha-chip-link gha-chip-started"
                  title={`Started “${session.title}”${session.repo ? ` in ${session.repo}` : ""}`}
                  onClick={(event) => go(event, session.id)}
                >
                  <ctx.ui.Icon name="arrow-right" size="small" />
                  {session.repo ? repoName(session.repo) : session.title}
                </button>
              )}
            </For>
            <Show when={started().length > 2}>
              <span class="gha-chip" title={started().slice(2).map((session) => session.title).join(", ")}>
                +{started().length - 2}
              </span>
            </Show>
          </div>
        </Show>
      </div>
      <div class="gha-row-actions" onClick={(event) => event.stopPropagation()}>
        <ctx.ui.Tooltip value="Archive">
          <ctx.ui.IconButton icon="archive" label="Archive" variant="ghost" size="small" onClick={() => void archiveSession(ctx, props.session)} />
        </ctx.ui.Tooltip>
      </div>
    </div>
  )
}

/** Whether a group of the list is folded away, kept with the app's preferences, and the switch that folds it. */
function useFolded(id: () => string) {
  const ctx = usePlugin<typeof definition>()
  const folded = () => ctx.stores.prefs.value.collapsed.includes(id())
  const toggle = () =>
    ctx.stores.prefs.update((draft) => {
      draft.collapsed = folded() ? draft.collapsed.filter((entry) => entry !== id()) : [...draft.collapsed, id()]
      return undefined
    })
  return [folded, toggle] as const
}

/**
 * A group's icon, which is also the button that folds it, as in the Copilot app. At rest it shows what the group is;
 * while the header is hovered or the button has the keyboard, a chevron takes its place, turned while the group is open.
 */
function FoldToggle(props: { name: string; icon: IconName; folded: boolean; onToggle: () => void }) {
  const ctx = usePlugin<typeof definition>()
  return (
    <button class="gha-folder-toggle" aria-label={`${props.folded ? "Expand" : "Collapse"} ${props.name}`} aria-expanded={!props.folded} onClick={props.onToggle}>
      <span class="gha-folder-kind">
        <ctx.ui.Icon name={props.icon} size="small" />
      </span>
      <span class="gha-folder-chevron">
        <ctx.ui.Icon name="chevron-right" size="small" />
      </span>
    </button>
  )
}

/**
 * A group's rows, which slide closed and open instead of jumping. They stay in the page while folded, out of reach
 * of the keyboard and screen readers.
 */
function Fold(props: { folded: boolean; children: JSX.Element }) {
  let element!: HTMLDivElement
  // The attribute, not the property: it is what browsers act on, and what every one of them reflects.
  createEffect(() => (props.folded ? element.setAttribute("inert", "") : element.removeAttribute("inert")))
  return (
    <div ref={element} class={`gha-collapse${props.folded ? " gha-collapse-closed" : ""}`}>
      <div class="gha-collapse-inner">{props.children}</div>
    </div>
  )
}

/**
 * A repository in the list, with its sessions under a header that folds them away. Its name opens the repository's
 * page, and the repository that page belongs to is highlighted, as in the Copilot app.
 */
function FolderSection(props: { folder: Folder }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const repo = () => props.folder.repo
  const [folded, toggle] = useFolded(() => `folder:${repo()}`)
  const open = () => state.open({ page: "repo", repo: repo() })
  const selected = () => {
    const route = state.nav.route()
    return route.page !== "home" && route.repo === repo()
  }
  /** A private repository keeps its lock; any other shows a folder, open while its sessions show. */
  const icon = (): IconName => (props.folder.entry?.isPrivate ? "lock" : folded() ? "folder" : ctx.icons.folderOpen)
  const menu = () => [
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
    <section class="gha-section gha-folder" data-repo={repo()}>
      <div class={`gha-folder-header${selected() ? " gha-folder-selected" : ""}`}>
        <FoldToggle name={repo()} icon={icon()} folded={folded()} onToggle={toggle} />
        <button class="gha-folder-open" aria-label={`Open ${repo()}`} title={`Open ${repo()}`} onClick={open}>
          <Name>
            <span class="gha-folder-name">{repoName(repo())}</span>
            <span class="gha-folder-owner">{repo().split("/")[0]}</span>
          </Name>
        </button>
        <div class="gha-folder-actions">
          <ui.Tooltip value={`New session in ${repoName(repo())}`}>
            <ui.IconButton icon="new-session" label="New session" variant="ghost" size="small" onClick={() => newSession(ctx, repo())} />
          </ui.Tooltip>
          <ui.Menu label={`Actions for ${repo()}`} trigger="icon" icon="outline-dots" placement="bottom-end" items={menu()} />
        </div>
      </div>
      <Fold folded={folded()}>
        <Show when={props.folder.sessions.length > 0} fallback={<div class="gha-empty gha-folder-empty">No sessions yet</div>}>
          <div class="gha-list">
            <For each={props.folder.sessions}>{(session) => <SessionRow session={session} showRepo={false} />}</For>
          </div>
        </Show>
      </Fold>
    </section>
  )
}

/** Chats: sessions in no repository, in a group like a repository's, whose + starts a new one. */
function ChatsSection(props: { chats: SessionNode[] }) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const [folded, toggle] = useFolded(() => "chats")
  return (
    <section class="gha-section gha-folder gha-chats">
      <div class="gha-folder-header">
        <FoldToggle name="Chats" icon="comment" folded={folded()} onToggle={toggle} />
        <span class="gha-folder-open gha-folder-label">
          <span class="gha-folder-name">Chats</span>
        </span>
        <div class="gha-folder-actions gha-folder-actions-shown">
          <ui.Tooltip value="New chat, in no repository">
            <ui.IconButton icon="plus" label="New chat" variant="ghost" size="small" onClick={() => void newChat(ctx)} />
          </ui.Tooltip>
        </div>
      </div>
      <Fold folded={folded()}>
        <Show when={props.chats.length > 0} fallback={<div class="gha-empty gha-folder-empty">No chats yet</div>}>
          <div class="gha-list">
            <For each={props.chats}>{(session) => <SessionRow session={session} />}</For>
          </div>
        </Show>
      </Fold>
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
          <Button onClick={() => void load()}>
            Try again
          </Button>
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
                      <Name>{session.title}</Name>
                      <div class="gha-row-meta">
                        <span>{session.repo ? repoName(session.repo) : "Chat"}</span>
                        <Show when={session.branch}>
                          <span class="gha-mono gha-ellipsis">{session.branch}</span>
                        </Show>
                        <span>{relativeTime(session.updatedAt)}</span>
                      </div>
                    </div>
                    <Button variant="ghost" icon="outline-undo" onClick={() => void restore(session)}>
                      Restore
                    </Button>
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
  // Beside the page, filtering is a button in the header, and its field shows only while it is on or something is
  // typed in it. In the home page's Sessions tab, which has no header, the field is always there.
  const [filtering, setFiltering] = createSignal(false)
  const fieldShown = () => !props.beside || filtering() || filter() !== ""
  let field: HTMLInputElement | undefined
  const closeFilter = () => {
    setFiltering(false)
    state.setHub("filter", "")
  }
  const toggleFilter = () => {
    if (fieldShown()) return closeFilter()
    setFiltering(true)
    queueMicrotask(() => field?.focus())
  }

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

  const addButton = () => (
    <ui.Tooltip value="Add repository">
      <ui.IconButton icon="folder-add-left" label="Add repository" variant="ghost" size="small" onClick={() => addRepository(ctx)} />
    </ui.Tooltip>
  )
  const archiveButton = () => (
    <ui.Tooltip value={archived() ? "Back to sessions" : "Archived sessions"}>
      <ui.IconButton
        icon={archived() ? "arrow-left" : "archive"}
        label={archived() ? "Back to sessions" : "Archived sessions"}
        variant="ghost"
        size="small"
        onClick={() => setArchived(!archived())}
      />
    </ui.Tooltip>
  )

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
          <Show when={state.sessionsLoading()}>
            <ui.Loader size="small" />
          </Show>
          <span class="gha-spacer" />
          <div class="gha-sidebar-actions">
            <span class={fieldShown() ? "gha-pressed" : undefined}>
              <ui.Tooltip value={fieldShown() ? "Stop filtering" : "Filter sessions"}>
                <ui.IconButton icon="magnifying-glass" label="Filter sessions" variant="ghost" size="small" onClick={toggleFilter} />
              </ui.Tooltip>
            </span>
            {addButton()}
            {archiveButton()}
            <ui.Tooltip value="New session">
              <ui.IconButton icon="new-session" label="New session" variant="ghost" size="small" onClick={() => void pickNewSession(ctx)} />
            </ui.Tooltip>
          </div>
        </header>
      </Show>
      <Show when={fieldShown()}>
        <div class={`gha-sidebar-tools${props.beside ? " gha-sidebar-filter" : ""}`}>
          <div class="gha-hub-search">
            <ui.Icon name="magnifying-glass" size="small" />
            <input
              ref={field}
              class="gha-search-input"
              type="search"
              aria-label="Filter sessions"
              placeholder="Filter sessions"
              value={filter()}
              onInput={(event) => state.setHub("filter", event.currentTarget.value)}
              onKeyDown={(event) => event.key === "Escape" && (props.beside ? closeFilter() : state.setHub("filter", ""))}
            />
            <Show when={!props.beside && state.sessionsLoading()}>
              <ui.Loader size="small" />
            </Show>
          </div>
          <Show when={!props.beside}>
            {addButton()}
            {archiveButton()}
          </Show>
        </div>
      </Show>
      <div class="gha-scroll" ref={bounce}>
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
              <Button onClick={() => void state.loadRepositories(true)}>
                Try again
              </Button>
            </div>
          </Show>
          <Show when={tree().chats.length > 0 || !filter().trim()}>
            <ChatsSection chats={tree().chats} />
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
          <Button variant="ghost" onClick={props.close}>
            Close
          </Button>
          <Button variant="contrast" icon="check" disabled={!ticked().length || busy()} busy={busy()} onClick={() => void add()}>
            {label()}
          </Button>
        </div>
      }
    >
      <div class="gha-add-repo">
        <Show when={ctx.desktop}>
          <div class="gha-add-folder">
            <Button icon="folder" disabled={busy()} onClick={() => void pick()}>
              Choose a folder…
            </Button>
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
        <div class="gha-add-repo-list" ref={bounce}>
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
