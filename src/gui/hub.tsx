import { createEffect, createSignal, For, Match, onMount, Show, Switch } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { GhStatus, GitHubNotification, Item } from "../shared/types"
import { itemKey } from "../shared/types"
import { relativeTime, repoName } from "../shared/format"
import type { definition } from "./definition"
import { newChat, newIssue, pickNewSession } from "./actions"
import { ISSUE_VIEWS, PULL_VIEWS, type ListView } from "./model"
import { NavArrows } from "./navbar"
import { remember } from "./remember"
import { besideSessions, SessionsToggle, Sidebar, useFrame } from "./sidebar"
import { useState } from "./state"
import { ItemRow, JobRow } from "./work"

type HubView = "sessions" | "pulls" | "issues"

const VIEW_LABELS: Record<HubView, string> = { sessions: "Sessions", pulls: "Pull requests", issues: "Issues" }

const ACTIVE_JOBS = new Set(["watching", "fixing", "waiting-review", "ready", "merging", "blocked"])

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

  /** A pull request or an issue opens in the panel. Anything else, such as a release, is a page for the browser. */
  const open = (item: GitHubNotification) => {
    if (!item.number || (item.kind !== "pull" && item.kind !== "issue")) return ctx.system.openExternal(item.url)
    props.close()
    const ref = { repo: item.repo, number: item.number, title: item.title }
    if (item.kind === "pull") state.openPull(ref)
    else state.openIssue(ref)
  }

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
                <div class="gha-row" role="button" tabIndex={0} onClick={() => open(item)}>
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

/** The Pull requests or Issues view: one chip per list, as in the Copilot app, and the chosen list under them. */
function ListsView(props: { kind: "pull" | "issue"; views: readonly ListView[]; onOpen: (item: Item) => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const stored = `gha.hub.${props.kind}.view`
  const active = () => state.hub[props.kind].active ?? props.views[0].id
  const setActive = (id: string) => state.setHub(props.kind, "active", id)
  const text = () => state.hub[props.kind].text
  const setText = (value: string) => state.setHub(props.kind, "text", value)
  /** A search typed into the box: one more list, next to the fixed ones. */
  const found = () => state.hub[props.kind].found
  const setFound = (view: ListView | undefined) => state.setHub(props.kind, "found", view)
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
 * It renders in a side panel tab, and in a dialog when no session is open. Beside the session list it has no
 * Sessions tab of its own.
 */
export function Hub(props: { onOpen: (item: Item) => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const frame = useFrame()
  const beside = () => besideSessions(frame)
  const views = (): HubView[] => (beside() ? ["pulls", "issues"] : ["sessions", "pulls", "issues"])
  /** The view on screen: Pull requests stands in for Sessions while the session list is beside the page. */
  const view = () => (beside() && state.hub.view === "sessions" ? "pulls" : state.hub.view)
  const setView = (value: HubView) => state.setHub("view", value)
  const [status, setStatus] = createSignal<GhStatus>()

  const check = () =>
    state
      .gh()
      .status({})
      .then(setStatus)
      .catch((error) => setStatus({ ok: false, error: errorMessage(error) }))

  onMount(() => void check())

  const reviews = () => state.inbox()?.reviewRequests.length ?? 0

  return (
    <div class="gha-hub">
      <header class="gha-hub-header">
        <SessionsToggle in="page" />
        <NavArrows />
        <ui.Icon name="github" />
        <div class="gha-hub-heading">
          <span class="gha-hub-title">GitHub</span>
          <Show when={status()?.user ?? state.repositories()?.viewer}>{(user) => <span class="gha-hub-subtitle">@{user()}</span>}</Show>
        </div>
        <span class="gha-spacer" />
        <Show when={!beside()}>
          <ui.Tooltip value="New chat, in no repository">
            <ui.IconButton icon="comment" label="New chat" variant="ghost" size="small" onClick={() => void newChat(ctx)} />
          </ui.Tooltip>
          <ui.Button size="small" variant="contrast" icon="new-session" onClick={() => void pickNewSession(ctx)}>
            New session
          </ui.Button>
        </Show>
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
        <For each={views()}>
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
              <Sidebar />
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
