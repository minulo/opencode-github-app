import ui from "@opencode/ui"
import { hub } from "./hub"
import { local, services, surface, version } from "./kit"
import { navBar } from "./navbar"
import type { Route } from "./nav"
import { place } from "./placement"
import { prefs, setPrefs } from "./remember"
import { repoPage } from "./repo"
import { sessionList } from "./sessions"
import { useState } from "./state"
import type { Child } from "./parts"

/** The narrowest and widest the session list goes beside the page, and how wide it starts, in points. */
const NARROWEST = 200
const WIDEST = 420
const USUAL = 260
/** Under this width there is no room for both: the list covers the page while it is open. */
const ROOM = 420

const within = (width: number) => Math.min(WIDEST, Math.max(NARROWEST, Math.round(width)))

/** The page of a route other than home, under the bar with the trail to it. */
function page(route: Exclude<Route, { page: "home" }>): Child[] {
  const { nav } = useState()
  if (route.page === "repo") return [navBar(), repoPage(route.repo, route.tab ?? "pulls", (tab) => nav.go({ ...route, tab }))]
  return [navBar()]
}

/** One view that goes from page to page, as a browser tab on github.com does. */
function shell(): UiNode {
  const route = useState().nav.route()
  return ui.col({ key: "page", w: "full", h: "full", minH: 0, grow: 1, minW: 0 }, [...(route.page === "home" ? [hub()] : page(route))])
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
  const at = [version(), view.dark, session, props.placement, Math.round(props.width), opened, sidebar.side, listWidth, collapsed.join()].join("|")
  return view.Memo("github", at, () =>
    surface(`github:${props.placement}`, view.dark, () => {
      place(props.placement, opened)
      if (!opened) return shell()
      if (props.width < ROOM) return sessionList(true)
      const [dragged, setDragged] = local<number | undefined>("frame:width", undefined)
      const width = within(dragged() ?? listWidth ?? USUAL)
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
    }),
  )
}
