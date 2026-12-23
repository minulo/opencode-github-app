import ui from "@opencode/ui"
import { errorMessage } from "../shared/errors"
import { relativeTime } from "../shared/format"
import { card, comment, commentBox, focusSoon } from "./comments"
import { hunkTail, type Entry, type HunkLine, type ThreadView } from "./conversation"
import { local, services } from "./kit"
import { fade, point, pointing } from "./motion"
import { arrow, button, chips, icon, iconButton, icons, meaning, mono, muted, name, prose, rich, spacer, quiet, title, type Child, type Meaning } from "./parts"
import { useState } from "./state"
import { openItem } from "./work"

/** What can be done with a review thread. */
export type ThreadActions = {
  /** Answers `false` when the reply was not sent, so the box keeps it. */
  reply: (thread: ThreadView, body: string) => Promise<boolean>
  resolve: (thread: ThreadView, resolved: boolean) => Promise<void>
  /** Hands the thread to the agent of the pull request's session. Left out when the pull request is not open. */
  fix?: (thread: ThreadView) => void
}

const REVIEW_VERB: Record<string, string> = {
  APPROVED: "approved these changes",
  CHANGES_REQUESTED: "requested changes",
  COMMENTED: "reviewed",
  DISMISSED: "left a review that was dismissed",
}

const REVIEW_LOOK: Record<string, [IconName, Meaning]> = { APPROVED: ["circle-check", "success"], CHANGES_REQUESTED: ["circle-x", "danger"] }

const EVENT_LOOK: Record<string, [IconName, Meaning]> = {
  merged: [icons.merged, "merged"],
  closed: ["circle-x", "danger"],
  reopened: ["status", "success"],
  review_requested: ["eye", "muted"],
  renamed: ["edit", "muted"],
  "cross-referenced": ["link", "muted"],
}

const CODE_LOOK: Record<HunkLine["type"], { mark: string; tint?: Color }> = {
  add: { mark: "+", tint: "status-success" },
  del: { mark: "−", tint: "status-danger" },
  context: { mark: " " },
}

/** One line of code from a diff: its mark, and the code, which goes on below when it is too long. */
export function codeLine(type: HunkLine["type"], content: string, before: Child[] = []): UiNode {
  const look = CODE_LOOK[type]
  return ui.row({ w: "full", align: "start", pr: 8 }, [
    look.tint && ui.box({ pin: { left: 0, right: 0, top: 0, bottom: 0 }, fill: look.tint, opacity: 0.14 }, []),
    ...before,
    mono(look.mark, { w: 20, textAlign: "center" }),
    mono(content || " ", { wrap: true, grow: 1, minW: 0, shrink: true, color: "text-base", selectable: true }),
  ])
}

/** A review thread: the code it is about, its comments, and a way to answer, settle or hand it to the agent. */
function thread(at: string, repo: string, value: ThreadView, actions?: ThreadActions): UiNode {
  const key = `${at}thread:${value.id}:`
  // A settled thread starts folded, as on GitHub.
  const [open, setOpen] = local(`${key}open:${value.isResolved}`, !value.isResolved)
  const [replying, setReplying] = local(`${key}replying`, false)
  const [busy, setBusy] = local<"reply" | "resolve" | undefined>(`${key}busy`, undefined)
  const lines = hunkTail(value.diffHunk, 4)
  /** Runs one thing at a time, and puts the reply box away unless the reply was not sent. */
  const run = async (what: "reply" | "resolve", action: () => Promise<boolean | void>) => {
    setBusy(what)
    try {
      const done = (await action()) !== false
      if (done) setReplying(false)
      return done
    } finally {
      setBusy(undefined)
    }
  }
  const path = `${value.path}${value.line ? `:${value.line}` : ""}`
  const header = ui.row(
    {
      key: `${key}header`,
      gap: 6,
      align: "center",
      w: "full",
      h: 24,
      role: "button",
      label: `${open() ? "Fold" : "Show"} the conversation on ${path}`,
      focusable: true,
      hoverGroup: true,
      onPress: () => setOpen(!open()),
    },
    [
      arrow(key, open()),
      title(path, { mono: true, size: 12, color: quiet(), hoverGroupColor: "text-strong" }),
      value.isOutdated && muted("Outdated"),
      value.isResolved && muted("Resolved", { color: "status-success" }),
    ],
  )
  // What is settled steps back until it is pointed at.
  const back = `${key}card`
  const strength = value.isResolved ? { opacity: 0.75 + 0.25 * fade(back, pointing(back).over), onHover: (event: UiEvent) => point(back, !!event.entered) } : {}
  if (!open()) return card([header], { key: `${key}card`, py: 4, ...strength })

  const controls = (does: ThreadActions) =>
    replying()
      ? commentBox(`${key}reply`, {
          placeholder: "Reply (Markdown)",
          submit: "Reply",
          busy: busy() === "reply",
          draft: `gha.draft.reply:${value.id}`,
          onSubmit: (body) => run("reply", () => does.reply(value, body)),
          onCancel: () => void setReplying(false),
        })
      : ui.row({ gap: 8, align: "center", wrap: true, w: "full" }, [
          button("Reply", {
            key: `${key}answer`,
            icon: "comment",
            onPress: () => {
              setReplying(true)
              focusSoon(`${key}reply`)
            },
          }),
          button(value.isResolved ? "Unresolve conversation" : "Resolve conversation", {
            key: `${key}resolve`,
            variant: "ghost",
            busy: busy() === "resolve",
            onPress: () => void run("resolve", () => does.resolve(value, !value.isResolved)),
          }),
          spacer(),
          !value.isResolved && does.fix && button("Fix with the agent", { key: `${key}fix`, icon: icons.agent, onPress: () => does.fix!(value) }),
        ])

  return card(
    [
      header,
      lines.length > 0 &&
        card(
          lines.map((line) => codeLine(line.type, line.text)),
          { px: 0, py: 0, gap: 0, clip: true },
        ),
      ...value.comments.map((entry) => comment({ key: `${key}${entry.id}`, repo, author: entry.author, body: entry.body, time: entry.createdAt, url: entry.url })),
      actions && controls(actions),
    ],
    { key: `${key}card`, gap: 8, ...strength },
  )
}

/** One line that says something happened: its mark, who did what, and when. */
function happened(key: string, look: [IconName, Meaning], words: UiRichItem[], when: string, end: Child[] = [], onLink?: () => void): UiNode {
  return ui.row({ key, gap: 8, align: "start", w: "full", pl: 10, minH: 24 }, [
    ui.box({ h: 20, center: true, shrink: false }, [icon(look[0], look[1] === "muted" ? "icon-weak" : meaning(look[1]), { size: 14 })]),
    rich([...words, { text: `  ${relativeTime(when)}` }], { minW: 0, shrink: true, ...(onLink ? { onLink } : {}) }),
    spacer(),
    ...end,
  ])
}

/** The conversation under a description: comments, reviews with their threads, commits and events, oldest first. */
export function timeline(at: string, repo: string, entries: readonly Entry[], actions?: ThreadActions): UiNode[] {
  const { System } = services()
  return entries.map((entry): UiNode => {
    if (entry.kind === "comment") {
      const { item } = entry
      return comment({ key: `${at}${item.id}`, repo, author: item.author, body: item.body, time: item.createdAt, url: item.url, note: "commented" })
    }
    if (entry.kind === "thread") return thread(at, repo, entry.thread, actions)
    if (entry.kind === "commits")
      return ui.box({ key: `${at}commits:${entry.commits[0]?.sha}`, pl: 16, w: "full" }, [
        ui.frame(
          { direction: "col", pl: 6, w: "full", borderSides: [0, 0, 0, 2], border: "border-weak" },
          entry.commits.map((commit) =>
            ui.row(
              {
                key: `${at}commit:${commit.sha}`,
                gap: 8,
                h: 26,
                px: 6,
                align: "center",
                w: "full",
                radius: 4,
                role: "button",
                label: commit.message,
                help: "Open the commit on GitHub",
                focusable: true,
                hover: "surface-hover",
                press: "surface-press",
                onPress: () => {
                  if (commit.url) System.OpenExternal(commit.url)
                },
              },
              [icon(icons.commit, "icon-weak", { size: 14 }), title(commit.message, { size: 12, color: quiet(), grow: 1 }), mono(commit.sha.slice(0, 7))],
            ),
          ),
        ),
      ])
    if (entry.kind === "event") {
      const { item } = entry
      const { source } = item
      return happened(
        `${at}${item.id}`,
        EVENT_LOOK[item.event] ?? ["dash", "muted"],
        [
          name(item.actor),
          ` ${item.text}`,
          source && { text: ` ${source.title}`, color: "text-base", href: "#source" },
          source && ` ${source.repo === repo ? "" : source.repo}#${source.number}`,
        ],
        item.createdAt,
        [],
        source && (() => openItem(source)),
      )
    }
    const { item, threads } = entry
    const { url } = item
    return ui.col({ key: `${at}${item.id}`, gap: 8, w: "full" }, [
      happened(
        `${at}${item.id}:line`,
        REVIEW_LOOK[item.state] ?? ["review", "muted"],
        [name(item.author), ` ${REVIEW_VERB[item.state] ?? item.state.toLowerCase()}`],
        item.createdAt,
        url ? [iconButton("square-arrow-top-right", "Open the review on GitHub", { key: `${at}${item.id}:open`, onPress: () => System.OpenExternal(url) })] : [],
      ),
      item.body.trim() !== "" && card([prose(`${at}${item.id}:body`, item.body, repo)]),
      ...threads.map((value) => thread(at, repo, value, actions)),
    ])
  })
}

/** Says that the timeline could not be read, so what is on the page is not all of it, and offers to read it again. */
export function incomplete(at: string, what: string, cause: unknown, onRetry: () => void): UiNode {
  return ui.frame(
    { direction: "row", key: `${at}incomplete`, role: "status", gap: 8, px: 10, py: 6, align: "center", w: "full", radius: 6, borderSides: [1, 1, 1, 1], border: "status-warning" },
    [
      icon("warning", "status-warning"),
      rich([{ text: `Some of this ${what}'s history couldn't be loaded. `, color: "text-base" }, errorMessage(cause)], { grow: 1, minW: 0, shrink: true }),
      button("Try again", { key: `${at}incomplete:retry`, variant: "ghost", onPress: onRetry }),
    ],
  )
}

/** Chooses how much of a timeline is on the page: everything, or only what people said. The choice is remembered. */
export function showing(at: string): UiNode {
  const state = useState()
  return chips(
    `${at}showing`,
    state.talk() ? "talk" : "all",
    [
      { id: "all", label: "Everything" },
      { id: "talk", label: "Comments and reviews" },
    ],
    (id) => state.setTalk(id === "talk"),
  )
}
