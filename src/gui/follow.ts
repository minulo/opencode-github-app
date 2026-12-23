import { later, services } from "./kit"

/** This plugin's tabs in a session's side panel, by their instance: "work" is the GitHub tab. */
const OWN = "github-app:"

/** The instance of this plugin's tab that a session's side panel has on screen, if any. */
function visibleTab(session: string) {
  const { Layout } = services()
  const stored = Layout.StoredPanels(session)
    .filter((key) => key.startsWith(OWN))
    .map((key) => key.slice(OWN.length))
  return ["work", ...stored].find((instance) => Layout.PanelState(instance, session) === "visible")
}

/** Opening a panel takes the app a moment, in which it says that the panel is closed. */
const SETTLE = 1_000

/**
 * Keeps the GitHub panel on screen from one session to the next. OpenCode keeps a side panel per session, so a
 * session that is new, or was last seen without the panel, would otherwise open without it. A session whose side
 * panel shows something else, such as a browser, keeps it on screen: GitHub joins its tab strip, one click away.
 *
 * The function it returns looks at what is on screen. Something OpenCode draws again as panels change has to call it.
 */
export function keepPanel(now: () => number = Date.now) {
  /** The session last on screen, and the tab of ours its side panel showed when last looked at. */
  let last: { id: string; tab?: string } | undefined
  let settled = 0
  return () => {
    const { Layout, Sessions } = services()
    const session = Sessions.Routed()?.id
    // Home and drafts have no session: what the last session showed is kept for the next one.
    if (!session) return
    const tab = visibleTab(session)
    const follows = last && last.id !== session && !tab ? last.tab : undefined
    if (follows) {
      last = { id: session, tab: follows }
      settled = now() + SETTLE
      const open = (mode: OpenPanelMode) => later(() => Layout.OpenPanel("github", { sessionId: session, instance: follows, mode }))
      // Another tab is on screen: `append` adds ours to the strip without selecting it. Otherwise `select` opens the
      // side region on a wide window, and keeps a narrow one on the view it shows.
      if (!Layout.RegionOpen(session)) open("select")
      else if (Layout.PanelState(follows, session) === "closed") open("append")
      return
    }
    if (last?.id === session && !tab && now() < settled) return
    last = { id: session, ...(tab ? { tab } : {}) }
  }
}
