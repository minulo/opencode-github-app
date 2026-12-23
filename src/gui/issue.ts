import ui from "@opencode/ui"
import { errorCode } from "../shared/errors"
import type { IssueAction, ItemRef } from "../shared/types"
import { itemKey } from "../shared/types"
import { startSession } from "./actions"
import { comment, commentBox } from "./comments"
import { issueEntries, talkOnly } from "./conversation"
import { discussion, fail, goToSession, header, itemPage, knownFacts, links, opening } from "./item-page"
import { later, load, services } from "./kit"
import { button, GUTTER, icons, label, muted, scroll, type Entry } from "./parts"
import { issueTabId, useState } from "./state"
import { incomplete, showing, timeline } from "./timeline"

/**
 * An issue's page, laid out as on GitHub: the description, then everything that happened, then the comment box.
 *
 * `onPull` is what to do when the number turns out to be a pull request: GitHub sends such an address on, and so
 * does the panel. `popOut` adds "Open in a tab of its own" to the menu.
 */
export function issuePage(ref: ItemRef, options: { onPull?: () => void; popOut?: () => void } = {}): UiNode {
  const state = useState()
  const item: ItemRef = { repo: ref.repo, number: ref.number }
  const { at, read, version, refresh } = itemPage("issue", item, issueTabId(item), () => state.gh().issue(item))
  const conversation = load(`${at}conversation`, version, () => state.gh().conversation({ ...item, kind: "issue" }))
  // A reference such as #12 doesn't say whether it is an issue or a pull request, so its link is the issue's.
  const moved = !!options.onPull && !!read.error && errorCode(read.error) === "not_found"
  if (moved) later(options.onPull!)
  const value = read.latest
  if (!value) return opening(at, item, moved ? undefined : read.error, refresh)

  const act = async (action: IssueAction) => {
    try {
      const { message } = await state.gh().issueAction({ ...item, action })
      services().Toast.Show({ variant: "success", title: message })
      refresh()
    } catch (cause) {
      fail("That didn't work", cause)
    }
  }
  const open = value.state === "OPEN"
  const talk = discussion(at, item, refresh, () => act(open ? "close" : "reopen"))
  const everything = issueEntries(value, conversation.latest)
  const menu = (): Entry[] => [
    ...(open
      ? ([
          { label: "Assign it to me", icon: "check", run: () => void act("assign-me") },
          { label: "Assign it to Copilot", icon: icons.agent, run: () => void act("assign-copilot") },
          "separator",
        ] satisfies Entry[])
      : []),
    ...links(value.url, options.popOut),
  ]

  return ui.col({ key: at, w: "full", grow: 1, minH: 0 }, [
    header({
      at,
      item: value,
      busy: read.loading,
      refresh,
      menu,
      did: ["opened this issue"],
      facts: value.labels.map(label),
      actions: [
        goToSession(at, value.link?.sessionID) ||
          button("New session", { key: `${at}start`, variant: "contrast", icon: "new-session", onPress: () => startSession({ ...item, title: value.title, kind: "issue" }) }),
      ],
    }),
    scroll(
      `${at}scroll`,
      () => [
        knownFacts([value.assignees.length > 0 && ["Assignees", [muted(value.assignees.map((login) => `@${login}`).join(", "), { wrap: true })]]]),
        comment({ key: `${at}description`, repo: value.repo, author: value.author, body: value.body, url: value.url, note: "opened this issue" }),
        !!conversation.error && incomplete(at, "issue", conversation.error, refresh),
        everything.length > 0 && showing(at),
        ...timeline(at, value.repo, state.talk() ? talkOnly(everything) : everything),
        commentBox(`${at}comment`, {
          submit: "Comment",
          busy: talk.busy() === "comment",
          draft: `gha.draft.comment:${itemKey(item)}`,
          onSubmit: talk.comment,
          aside: {
            busy: talk.busy() === "state",
            label: (hasText) => (open ? (hasText ? "Close with comment" : "Close issue") : hasText ? "Reopen with comment" : "Reopen issue"),
            run: talk.toggle,
          },
        }),
      ],
      { px: GUTTER, gap: 12, pt: 2 },
    ),
  ])
}
