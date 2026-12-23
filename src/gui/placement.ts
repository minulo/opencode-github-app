import ui from "@opencode/ui"
import { services } from "./kit"
import { iconButton, type Child } from "./parts"

/** Where the panel is being drawn: beside a session, on a narrow screen, or in a dialog when no session is open. */
export type Placement = "side" | "narrow" | "dialog"

let placement: Placement = "dialog"
let beside = false
let tight = false

/** Up to this width, in points, a list says how checks went by their mark alone. */
const TIGHT = 280

/** Set at the start of each drawing, for the views in it. */
export function place(where: Placement, listBeside: boolean, listWidth = Infinity) {
  placement = where
  beside = listBeside
  tight = listWidth <= TIGHT
}

/** Whether the session list has little room, so its rows leave out what their marks and cards say. */
export const tightList = () => tight

/** Whether the session list is on screen beside the page, so the page doesn't show the sessions again. */
export const besideSessions = () => beside

/**
 * The button that shows the session list beside the page. It sits in the page's header while the list is hidden; the
 * list's own header has the one that hides it.
 */
export function sessionsToggle(): Child {
  if (placement !== "side" || beside) return undefined
  return iconButton("sidebar", "Show sessions", { key: "page:toggle", onPress: () => services().Layout.TogglePanelSidebar() })
}

/** A page's top bar. In a dialog it ends with the button that closes it. */
export const bar = (children: Child[]) =>
  ui.row({ h: 44, px: 8, gap: 4, align: "center", w: "full", shrink: false }, [
    ...children,
    placement === "dialog" && iconButton("close", "Close", { key: "page:close", onPress: () => services().Dialog.Close() }),
  ])
