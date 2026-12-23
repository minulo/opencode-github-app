import ui from "@opencode/ui"
import { hub } from "./hub"
import { issuePage } from "./issue"
import { local, services, surface } from "./kit"
import { arrival } from "./motion"
import { navBar } from "./navbar"
import type { PullTab, Route } from "./nav"
import { place } from "./placement"
import { pullPage } from "./pull"
import { prefs, setPrefs } from "./remember"
import { repoPage } from "./repo"
import { sessionList } from "./sessions"
import { useState } from "./state"
import { LIST_WIDTH } from "./parts"

/** The narrowest and widest the session list goes beside the page, and how wide it starts, in points. */
const NARROWEST = 200
const WIDEST = 420
/** Under this width there is no room for both: the list covers the page while it is open. */
const ROOM = 420

const within = (width: number) => Math.min(WIDEST, Math.max(NARROWEST, Math.round(width)))

/** The page of a route. */
function page(route: Route): UiNode {
  const { nav, popOut } = useState()
  switch (route.page) {
    case "home":
      return hub()
    case "repo":
      return repoPage(route.repo, route.tab ?? "pulls", (tab) => nav.go({ ...route, tab }))
    case "pull":
      return pullPage(
        route,
        route.tab ?? "conversation",
        (tab) => nav.go({ ...route, tab }),
        () => popOut(route),
      )
    case "issue":
      // The address of a pull request written as an issue's: the page takes the issue's place in the history.
      return issuePage(route, { onPull: () => nav.replace({ page: "pull", repo: route.repo, number: route.number }), popOut: () => popOut(route) })
  }
}

/** One view that goes from page to page, as a browser tab on github.com does, under the bar with the trail to each. */
function shell(): UiNode {
  const route = useState().nav.route()
  const shown = ["page", route.page, route.page === "home" ? "" : route.repo, "number" in route ? route.number : ""].join(":")
  return ui.col({ key: "page", w: "full", h: "full", minH: 0, grow: 1, minW: 0 }, [
    route.page !== "home" && navBar(),
    ui.col({ key: shown, w: "full", grow: 1, minH: 0, minW: 0, opacity: arrival("page", shown) }, [page(route)]),
  ])
}

/**
 * The GitHub panel: the session list beside the page while the panel's sidebar is open, as in the Copilot app, and the
 * page alone otherwise, on a narrow screen and in the dialog.
 */
export function panel(view: View, props: { placement: "side" | "narrow" | "dialog"; width: number }): UiNode | null {
  const { Layout, Sessions } = services()
  // Everything the panel reads is read here, above the memo, so OpenCode knows when to draw it again.
  const sidebar = Layout.PanelSidebar()
  const session = Sessions.Routed()?.id
  const { listWidth, collapsed } = prefs()
  const opened = props.placement === "side" && sidebar.opened
  const from = [session, props.placement, Math.round(props.width), opened, sidebar.side, listWidth, collapsed.join()]
  return surface(view, `github:${props.placement}`, from, () => {
    const [dragged, setDragged] = local<number | undefined>("frame:width", undefined)
    const width = within(dragged() ?? listWidth ?? LIST_WIDTH)
    place(props.placement, opened, opened ? (props.width < ROOM ? props.width : width) : props.width)
    if (!opened) return shell()
    if (props.width < ROOM) return sessionList(true)
    const list = ui.box({ key: "list", w: "full", h: "full", minH: 0 }, [sessionList(true)])
    const end = sidebar.side === "end"
    const resize = (size: number) => {
      const next = within(end ? props.width - size : size)
      setDragged(next)
      if (next !== prefs().listWidth) setPrefs({ listWidth: next })
    }
    return ui.splitPane(
      {
        key: `split:${sidebar.side}`,
        w: "full",
        h: "full",
        dir: "horizontal",
        size: end ? props.width - width : width,
        minSize: end ? Math.max(0, props.width - WIDEST) : NARROWEST,
        maxSize: end ? props.width - NARROWEST : WIDEST,
        onResize: (event) => {
          if (event.size !== undefined) resize(event.size)
        },
      },
      end ? [shell(), list] : [list, shell()],
    )
  })
}

/** A pull request or an issue in a tab of its own, next to the GitHub tab. */
export function tabPage(view: View, item: { kind: "pull" | "issue"; repo: string; number: number }): UiNode | null {
  const id = `${item.kind}:${item.repo}#${item.number}`
  // The page reads which session is on screen, for its files to open in.
  return surface(view, `tab:${id}`, [services().Sessions.Routed()?.id], () => {
    place("side", false)
    if (item.kind === "issue") return ui.col({ w: "full", h: "full", minH: 0, pt: 8 }, [issuePage(item)])
    const [tab, setTab] = local<PullTab>(`tab:${id}`, "conversation")
    return ui.col({ w: "full", h: "full", minH: 0, pt: 8 }, [pullPage(item, tab(), (value) => void setTab(value))])
  })
}
