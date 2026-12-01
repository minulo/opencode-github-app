import { onCleanup } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { definition } from "./definition"
import { linkify } from "./markdown"
import { parseUrl } from "./nav"
import { useState } from "./state"

/**
 * Markdown from GitHub, shown as GitHub shows it: `#12` is a link, and a link to an issue or pull request opens in
 * the panel. Holding Cmd or Ctrl leaves a click to the app, which opens the address in the browser.
 */
export function Prose(props: { text: string; repo: string; class?: string }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const follow = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const anchor = (event.target as Element | null)?.closest?.("a[href]")
    const route = anchor ? parseUrl(anchor.getAttribute("href") ?? "") : undefined
    if (!route) return
    event.preventDefault()
    event.stopPropagation()
    state.nav.go(route)
  }
  // The listener captures, so it sees the click before whatever the app's own Markdown does with a link.
  const listen = (element: HTMLDivElement) => {
    element.addEventListener("click", follow, true)
    onCleanup(() => element.removeEventListener("click", follow, true))
  }
  return (
    <div class={`gha-markdown${props.class ? ` ${props.class}` : ""}`} ref={listen}>
      <ctx.ui.Markdown text={linkify(props.text, props.repo)} />
    </div>
  )
}
