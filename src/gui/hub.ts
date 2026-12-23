import ui from "@opencode/ui"
import { errorMessage } from "../shared/errors"
import type { GhStatus, GitHubNotification } from "../shared/types"
import { itemKey } from "../shared/types"
import { relativeTime, repoName } from "../shared/format"
import { newIssue, pickNewSession } from "./actions"
import { choice, frame, openDialog, type DialogView } from "./dialogs"
import { clearText, load, local, mounted, services, typed } from "./kit"
import { ISSUE_VIEWS, PULL_VIEWS, type ListView } from "./model"
import { navArrows } from "./navbar"
import { button, chips, empty, fact, facts, field, GUTTER, heading, icon, iconButton, loading, muted, problem, row, scroll, spacer, tabs, text, title, type Child } from "./parts"
import { bar, besideSessions, sessionsToggle } from "./placement"
import { remember } from "./remember"
import { sessionList } from "./sessions"
import { useState } from "./state"
import { itemRow, jobRow, openItem } from "./work"

type HubView = "sessions" | "pulls" | "issues"

const VIEW_LABELS: Record<HubView, string> = { sessions: "Sessions", pulls: "Pull requests", issues: "Issues" }

const ACTIVE_JOBS = new Set(["watching", "fixing", "waiting-review", "ready", "merging", "blocked"])

function notificationsDialog(view: DialogView): UiNode {
  const state = useState()
  const { System } = services()
  const [round, setRound] = choice(view, "round", 1)
  const [allRead, setAllRead] = choice(view, "read", false)
  const [failed, setFailed] = choice<string | undefined>(view, "failed", undefined)
  const read = load(`${view.key}notifications`, `${round()}`, () => state.gh().notifications({}))
  const items = read.latest?.items.map((item) => (allRead() ? { ...item, unread: false } : item))
  const error = failed() ?? (read.error ? errorMessage(read.error) : undefined)

  /** A pull request or an issue opens in the panel. Anything else, such as a release, is a page for the browser. */
  const open = (item: GitHubNotification) => {
    if (!item.number || (item.kind !== "pull" && item.kind !== "issue")) return System.OpenExternal(item.url)
    view.close()
    openItem({ kind: item.kind, repo: item.repo, number: item.number, title: item.title })
  }
  const markAll = async () => {
    try {
      await state.gh().markRead({})
      setAllRead(true)
    } catch (cause) {
      setFailed(errorMessage(cause))
    }
  }
  const reload = () => {
    setFailed(undefined)
    setAllRead(false)
    setRound((value) => value + 1)
  }

  return frame({
    title: "Notifications",
    description: "Unread activity from GitHub, newest first.",
    fill: true,
    children: [
      scroll(`${view.key}scroll`, [
        read.loading && loading(),
        !read.loading && error && problem(`${view.key}error`, "Couldn't load notifications.", error, reload),
        !read.loading && !error && !items?.length && empty("No notifications."),
        ...(read.loading ? [] : (items ?? [])).map((item) =>
          row({
            key: `${view.key}${item.id}`,
            label: item.title,
            gutter: 10,
            mark: ui.box({ w: 7, h: 7, radius: 4, ...(item.unread ? { fill: "status-info" as const } : {}) }, []),
            onPress: () => open(item),
            main: [
              title(item.title, item.unread ? { weight: "medium", color: "text-strong" } : {}),
              facts([fact(repoName(item.repo)), fact(item.reason.replace(/_/g, " ")), fact(relativeTime(item.updatedAt))]),
            ],
            end: [iconButton("square-arrow-top-right", "Open on GitHub", { key: `${view.key}${item.id}:open`, onPress: () => System.OpenExternal(item.url) })],
          }),
        ),
      ]),
    ],
    footer: [
      button("Close", { key: `${view.key}close`, variant: "ghost", onPress: view.close }),
      spacer(),
      button("Mark all read", { key: `${view.key}mark`, icon: "check", disabled: !items?.some((item) => item.unread), onPress: () => void markAll() }),
    ],
  })
}

/** What a list has, for a page that shows one: its rows, its error, or that it is on its way. */
export function listBody(place: string, kind: "pull" | "issue", view: ListView, words: { failed: string; none: string; showRepo?: boolean }): Child[] {
  const state = useState()
  const value = state.lists.get(`${kind}/${view.id}`)
  // Loads the list when it has never loaded, is a minute old, or a change on GitHub marked it stale.
  if (!value || Date.now() - value.at > 60_000) state.wantList(kind, view)
  if (!value) return [loading()]
  if ("error" in value) return [problem(`${place}:problem`, words.failed, value.error, () => void state.loadList(kind, view, true))]
  if (!value.items.length) return [empty(words.none)]
  const links = state.inbox()?.links
  return value.items.map((item) => itemRow(place, item, { link: links?.[itemKey(item)], showRepo: words.showRepo }))
}

/** The Pull requests or Issues view: one chip per list, as in the Copilot app, and the chosen list under them. */
function listsView(kind: "pull" | "issue", views: readonly ListView[]): Child[] {
  const state = useState()
  const { active = views[0].id, found } = state.hub[kind]
  const setList = (patch: Partial<(typeof state.hub)["pull"]>) => state.setHub({ [kind]: { ...state.hub[kind], ...patch } })
  const view = (active === "search" && found) || views.find((entry) => entry.id === active) || views[0]
  const searchKey = `hub:${kind}:search`

  const pick = (id: string) => {
    setList({ active: id })
    // A search is not a list to come back to after a restart.
    if (id !== "search") remember(`gha.hub.${kind}.view`, id)
  }
  const search = () => {
    const query = typed(searchKey).trim()
    if (!query) return
    const next: ListView = { id: "search", label: `Search: ${query}`, query: `${kind === "pull" ? "is:pr" : "is:issue"} ${query}` }
    setList({ active: "search", found: next })
    void state.loadList(kind, next, true)
  }
  const jobs = kind === "pull" ? Object.values(state.jobs.all()).filter((job) => ACTIVE_JOBS.has(job.status)) : []

  mounted(`hub:${kind}`, () => {
    if (!state.inbox()) void state.loadInbox()
    if (kind === "pull") void state.loadJobs()
  })

  return [
    ui.box({ px: GUTTER - 6, pt: 10, w: "full", shrink: false }, [chips(`hub:${kind}:lists`, view.id, found ? [...views, found] : views, pick)]),
    ui.row({ px: GUTTER, py: 10, gap: 6, align: "center", w: "full", shrink: false }, [
      field(searchKey, {
        label: "Search",
        placeholder: kind === "pull" ? "Search pull requests on GitHub, then press Enter" : "Search issues on GitHub, then press Enter",
        search: true,
        onSubmit: search,
        onEscape: () => {
          clearText(searchKey)
          setList({ found: undefined, ...(active === "search" ? { active: views[0].id } : {}) })
        },
      }),
      iconButton("refresh", "Refresh this list", { key: `hub:${kind}:refresh`, busy: state.listLoading(`${kind}/${view.id}`), onPress: () => void state.loadList(kind, view, true) }),
      kind === "issue" && button("New issue", { key: "hub:new-issue", icon: "plus-small", onPress: () => newIssue() }),
    ]),
    scroll(`hub:${kind}:${view.id}:scroll`, [
      jobs.length > 0 && heading("Agent Merge", jobs.length),
      ...jobs.map(jobRow),
      jobs.length > 0 && heading(view.label),
      ...listBody(`hub:${kind}`, kind, view, { failed: "Couldn't load this list.", none: kind === "pull" ? "No pull requests here." : "No issues here." }),
    ]),
  ]
}

/**
 * Home: sessions by repository, pull requests and issues, laid out like the GitHub Copilot app's sidebar. Beside the
 * session list it has no Sessions tab of its own.
 */
export function hub(): UiNode {
  const state = useState()
  const beside = besideSessions()
  const views: HubView[] = beside ? ["pulls", "issues"] : ["sessions", "pulls", "issues"]
  // Pull requests stands in for Sessions while the session list is beside the page.
  const view = beside && state.hub.view === "sessions" ? "pulls" : state.hub.view
  const [round, setRound] = local("hub:check", 1)
  const status = load<GhStatus>("hub:status", `${round()}`, () =>
    state
      .gh()
      .status({})
      .catch((error) => ({ ok: false, error: errorMessage(error) })),
  )
  const check = () => setRound((value) => value + 1)
  const reviews = state.inbox()?.reviewRequests.length ?? 0
  const user = status.latest?.user ?? state.repositories()?.viewer

  return ui.col({ key: "hub", w: "full", h: "full", minH: 0, grow: 1 }, [
    bar([
      sessionsToggle(),
      ...navArrows(),
      ui.box({ w: 2 }, []),
      icon("github"),
      text("GitHub", { weight: "medium", color: "text-strong" }),
      user && muted(`@${user}`, { noWrap: true, fadeOut: true, shrink: true, minW: 0 }),
      spacer(),
      !beside && button("New session", { key: "hub:new", variant: "contrast", icon: "new-session", onPress: () => void pickNewSession() }),
      iconButton("notifications", "Notifications", { key: "hub:notifications", onPress: () => openDialog("list", notificationsDialog) }),
      iconButton("refresh", "Refresh", {
        key: "hub:refresh",
        busy: state.inboxLoading() || state.repositoriesLoading(),
        onPress: () => {
          check()
          void state.loadInbox(true)
          void state.loadRepositories(true)
          void state.loadSessions(true)
          void state.loadJobs()
        },
      }),
    ]),
    tabs(
      "hub:tabs",
      view,
      views.map((id) => ({
        id,
        label: VIEW_LABELS[id],
        ...(id === "pulls" && reviews > 0 ? { badge: reviews, help: `${reviews} waiting for your review` } : {}),
      })),
      (id) => {
        state.setHub({ view: id })
        remember("gha.hub.view", id)
      },
    ),
    ...(status.latest?.ok === false
      ? [
          problem(
            "hub:gh",
            "The GitHub CLI isn't ready.",
            status.latest.error,
            check,
            "Install it from cli.github.com and run gh auth login in a terminal, then try again.",
          ),
        ]
      : view === "sessions"
        ? [sessionList(false)]
        : view === "pulls"
          ? listsView("pull", PULL_VIEWS)
          : listsView("issue", ISSUE_VIEWS)),
  ])
}
