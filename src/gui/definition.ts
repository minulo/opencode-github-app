import { Schema } from "effect"
import { Plugin, Store } from "@opencode/plugin/gui"

const svg = (body: string, stroke = 1.25) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`

const pull = svg(
  '<circle cx="4" cy="3.5" r="1.5"/><circle cx="4" cy="12.5" r="1.5"/><circle cx="12" cy="12.5" r="1.5"/><path d="M4 5v6"/><path d="M12 11V6.5a2 2 0 0 0-2-2H7.5"/><path d="M9 3 7.5 4.5 9 6"/>',
)
const draft = svg(
  '<circle cx="4" cy="3.5" r="1.5"/><circle cx="4" cy="12.5" r="1.5"/><circle cx="12" cy="12.5" r="1.5"/><path d="M4 5v6"/><path d="M12 4.5v.01M12 7.5v.01"/>',
)
const merged = svg(
  '<circle cx="4" cy="3.5" r="1.5"/><circle cx="4" cy="12.5" r="1.5"/><circle cx="12" cy="8.5" r="1.5"/><path d="M4 5v6"/><path d="M4 5c0 2.2 1.8 3.5 4 3.5h2.5"/>',
)
const closed = svg(
  '<circle cx="4" cy="3.5" r="1.5"/><circle cx="4" cy="12.5" r="1.5"/><circle cx="12" cy="12.5" r="1.5"/><path d="M4 5v6"/><path d="m10.5 3.5 3 3m0-3-3 3"/><path d="M12 9v2"/>',
)
const issue = svg('<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="1.1" fill="currentColor"/>')
/** The issue mark with a plus in place of its dot: a new issue. */
const newIssue = svg('<circle cx="8" cy="8" r="6"/><path d="M8 5.5v5M5.5 8h5"/>')
const issueClosed = svg('<circle cx="8" cy="8" r="6"/><path d="m5.5 8 1.75 1.75L10.5 6.5"/>')
const commit = svg('<circle cx="8" cy="8" r="2.5"/><path d="M1.5 8h4M10.5 8h4"/>')
const agent = svg(
  '<path d="M7 2.5 8.2 5.8 11.5 7 8.2 8.2 7 11.5 5.8 8.2 2.5 7l3.3-1.2Z"/><path d="M12 10.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6Z"/>',
)
/**
 * The app's own "folder" icon, opened: the same outline and tab, with the front tipped forward. The app has no open
 * folder, and its folder is drawn with a 1-px line, so this one is too, or the two would differ in weight as they swap.
 */
const folderOpen = svg('<path d="M1.5 13.5V2.5H5.5L8.5 5.5H12.5V7.5"/><path d="M1.5 13.5L3.5 7.5H14.5L12.5 13.5H1.5Z"/>', 1)
const working = svg(
  '<circle cx="8" cy="8" r="6" opacity="0.35"/><path d="M8 2a6 6 0 0 1 6 6"><animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur="1.2s" repeatCount="indefinite"/></path>',
)

export const definition = Plugin.define({
  icons: { pull, draft, merged, closed, issue, issueClosed, newIssue, commit, agent, working, folderOpen },
  stores: {
    prefs: Store.global(
      Schema.Struct({
        collapsed: Schema.Array(Schema.String),
      }),
      { collapsed: [] },
    ),
  },
})
