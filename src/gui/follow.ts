import { createEffect } from "solid-js"
import type { SessionRef } from "@opencode/plugin/gui"
import type { Ctx } from "./state"

/** The key of this plugin's tab that a session's side panel has on screen, if any. */
export function visibleTab(ctx: Ctx, session: SessionRef) {
  return ["work", ...ctx.layout.stored(session)].map((id) => `${ctx.id}:${id}`).find((key) => ctx.layout.state(key, session) === "visible")
}

/**
 * Keeps the GitHub panel on screen from one session to the next. OpenCode keeps a side panel per session, so a
 * session that is new, or was last seen without the panel, would otherwise open without it. A session whose side
 * panel shows something else, such as a browser, keeps it on screen: GitHub joins its tab strip, one click away.
 */
export function keepPanel(ctx: Ctx) {
  /** The session last on screen, and the tab of ours its side panel showed when last looked at. */
  let last: { id: string; tab?: string } | undefined
  createEffect(() => {
    const session = ctx.sessions.current()
    // Home and drafts have no session: what the last session showed is kept for the next one.
    if (!session) return
    const tab = visibleTab(ctx, session)
    if (last && last.id !== session.id && last.tab && !tab) {
      if (ctx.layout.side?.opened(session)) {
        // Another tab is on screen: `append` adds ours to the strip without selecting it.
        if (ctx.layout.state(last.tab, session) === "closed") ctx.layout.open(last.tab, session, { tab: "append" })
      }
      // `select` keeps a narrow window on the view it shows and opens the side region on a wide one.
      else ctx.layout.open(last.tab, session, { tab: "select" })
      last = { id: session.id, tab: last.tab }
      return
    }
    last = { id: session.id, tab }
  })
}
