import plugin from "@opencode/plugin"
import { checkLabel } from "../shared/format"
import { CHAT_ACTION_LANGUAGE, parseChatAction } from "./chat-action"
import { chatCard } from "./chat-card"
import { addCommands } from "./commands"
import { addDialogs } from "./dialogs"
import { keepPanel } from "./follow"
import { panel, tabPage } from "./frame"
import { changed, services, sessionChanged, start, surface, version } from "./kit"
import { parseUrl, place } from "./nav"
import { icons } from "./parts"
import { addPills } from "./pills"
import { onPrefs } from "./remember"
import { SETTING_ENTRIES, settingsPage } from "./settings"
import { createState, parseTabId } from "./state"

/** The GitHub panel for the desktop app: everything it adds to a window. */
export = plugin.defineWindow((ctx) => {
  start(ctx)
  const state = createState()
  onPrefs(changed)
  const { Layout, Sessions, Theme } = services()
  // The colour of secondary text is worked out from the theme's.
  Theme.Changed.Connect(changed)

  addDialogs()
  addCommands(toggleWork)
  addPills()

  /**
   * The GitHub tab is what the current session's side panel shows. A narrow window has no side panel, and doesn't say
   * which of its views is on screen, so there the button always opens GitHub.
   */
  const hubShown = () => !Layout.Narrow() && !!Sessions.Routed() && Layout.PanelState("work") === "visible"
  /** Shows the GitHub panel, or hides the side panel when that is what it shows. */
  function toggleWork() {
    if (hubShown()) Layout.HidePanel("github", { instance: "work" })
    else state.openWork()
  }

  const tabTitle = (id: string) => (id === "work" ? "GitHub" : (state.titles.get(id) ?? `#${parseTabId(id)?.number ?? ""}`))
  const tabIcon = (id: string): IconName => (id === "work" ? "github" : id.startsWith("pr/") ? icons.pull : icons.issue)

  ctx.AddPanel({
    id: "github",
    title: "GitHub",
    description: "Sessions, pull requests and issues",
    icon: "github",
    wide: true,
    // Room for the session list beside the page. OpenCode keeps the width the user drags the side panel to instead.
    width: 720,
    mobile: { title: "GitHub", order: 60, kind: "menu", icon: "github" },
    // The GitHub tab is always there, first in the strip, like a sidebar. Pull requests and issues come and go.
    list: (_, open) => {
      version()
      return [
        { instance: "work", title: "GitHub", icon: "github", pinned: true, draggable: false },
        ...open.filter((id) => !!parseTabId(id)).map((instance) => ({ instance, title: tabTitle(instance), icon: tabIcon(instance) })),
      ]
    },
    render: (view, { instance, placement, width }) => {
      const item = instance ? parseTabId(instance) : undefined
      // On a narrow window the panel is one view, without tabs.
      return item ? tabPage(view, item) : panel(view, { placement: placement === "mobile" ? "narrow" : "side", width })
    },
    closedTab: ({ instance }) => (instance && parseTabId(instance) ? { title: tabTitle(instance), icon: tabIcon(instance), data: instance } : undefined),
    restore: ({ sessionId, instance }, data) => void state.openTab(data ?? instance ?? "work", sessionId),
  })

  const follow = keepPanel()
  Sessions.RoutedChanged.Connect(follow)
  Sessions.RoutedChanged.Connect(sessionChanged)
  ctx.AddTitlebarItem({
    id: "work",
    show: () => {
      version()
      // OpenCode asks for this button again whenever a panel opens or closes, which is when to look where ours is.
      follow()
      const reviews = state.inbox()?.reviewRequests.length ?? 0
      return {
        label: reviews ? `GitHub · ${reviews} review${reviews === 1 ? "" : "s"}` : "GitHub",
        title: "GitHub: sessions, pull requests and issues",
        icon: "github",
        pressed: hubShown(),
      }
    },
    run: toggleWork,
  })

  // An agent's offer of a pull request or an issue, a fenced `github-app` block, is a button in the chat.
  ctx.AddCodeBlock({
    id: "action",
    languages: [CHAT_ACTION_LANGUAGE],
    render: (view, { code, sessionId }) => {
      const action = parseChatAction(code)
      if (!action) return undefined
      const directory = sessionId ? Sessions.Get(sessionId)?.directory : undefined
      return view.Memo("action", `${version()}|${view.dark}|${directory}|${code}`, () => surface(`chat:${sessionId}:${code}`, view.dark, () => chatCard(action, directory)))
    },
  })

  // A link to a pull request or an issue that the app routes to plugins opens in the panel.
  ctx.AddLinkHandler({
    id: "items",
    match: (link) => {
      const page = parseUrl(link.href)?.page
      return page === "pull" || page === "issue"
    },
    open: (link) => {
      const route = parseUrl(link.href)
      if (route) state.open(route)
    },
  })

  ctx.AddMenuItem({
    menu: "session.panel",
    id: "work",
    title: "GitHub",
    icon: "github",
    order: 40,
    keybind: "work",
    detail: () => {
      version()
      const reviews = state.inbox()?.reviewRequests.length
      return reviews ? `${reviews} review${reviews === 1 ? "" : "s"}` : undefined
    },
    opened: hubShown,
    run: toggleWork,
  })
  const pullOf = (sessionId: string | undefined) => {
    version()
    const directory = sessionId ? Sessions.Get(sessionId)?.directory : undefined
    return directory ? state.branches.get(directory)?.pull : undefined
  }
  ctx.AddMenuItem({
    menu: "session.panel",
    id: "pull",
    title: "Pull request",
    icon: icons.pull,
    order: 41,
    when: (sessionId) => !!pullOf(sessionId),
    detail: (sessionId) => {
      const pull = pullOf(sessionId)
      return pull && `#${pull.number} · ${checkLabel(pull.checks, pull.checksSummary)}`
    },
    opened: (sessionId) => {
      const pull = pullOf(sessionId)
      return !!pull && hubShown() && place(state.nav.route()) === place({ page: "pull", repo: pull.repo, number: pull.number })
    },
    run: (sessionId) => {
      const pull = pullOf(sessionId ?? Sessions.Routed()?.id)
      if (pull) state.openPull(pull)
    },
  })

  ctx.AddSettingsPage({
    id: "github-app",
    title: "GitHub",
    description: "My Work, pull requests, sessions from issues, and Agent Merge.",
    icon: "github",
    entries: SETTING_ENTRIES,
    render: (view) => view.Memo("settings", `${version()}|${view.dark}`, () => surface("settings", view.dark, settingsPage)),
  })
})
