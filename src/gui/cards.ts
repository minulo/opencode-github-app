import ui from "@opencode/ui"
import { checkGlyph, checkLabel, relativeTime, repoName, reviewLabel } from "../shared/format"
import type { IssueDetail, Item, PullDetail } from "../shared/types"
import { itemKey } from "../shared/types"
import { peek } from "./kit"
import { sessionState, stateLabel, type Folder, type SessionNode } from "./model"
import { diffStat, fact, facts, icon, label, meaning, muted, quiet, text, type Child } from "./parts"
import { checkColor, stateGlyph } from "./sessions"
import { useState } from "./state"
import { itemMark } from "./work"

/**
 * The cards that show beside a row once the pointer has rested on it, as in the Copilot app: the whole of a name the
 * row had no room for, and what else is known, without opening it. They read nothing of their own.
 */

const WIDTH = 320

/** A mark and a line of what it stands for, under one another. */
const line = (mark: UiNode, children: Child[]) =>
  ui.row({ gap: 8, align: "start", w: "full" }, [
    ui.box({ w: 16, h: 20, center: true, shrink: false }, [mark]),
    ui.row({ grow: 1, minW: 0, shrink: true, gap: 8, wrap: true, align: "center" }, children.filter(Boolean)),
  ])

const card = (title: string, children: Child[]) => ui.col({ w: WIDTH, px: 6, py: 6, gap: 6 }, [text(title, { wrap: true, maxLines: 4, color: "text-strong" }), ...children])

const words = (content: string, color: Color = quiet()) => muted(content, { wrap: true, minW: 0, shrink: true, color })

/** The start of a description, without what makes it Markdown. */
export function opening(body: string | undefined): string {
  const plain = (body ?? "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#{1,6}|[-*+]|\d+\.|>)\s+(\[[ xX]\]\s+)?/gm, "")
    .replace(/[*_`~]{1,3}(\S[^*_`~]*)[*_`~]{1,3}/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
  return plain.length > 240 ? `${plain.slice(0, 240).replace(/\s+\S*$/, "")}…` : plain
}

/** A session: what its agent does and since when, where it works, its pull request, and the chat it came from. */
export function sessionCard(session: SessionNode): UiNode {
  const state = useState()
  const live = state.live(session.id)
  const doing = sessionState(session, live)
  const { pull } = session
  const chat = session.from ? state.sessions().find((entry) => entry.id === session.from) : undefined
  const started = state.sessions().filter((entry) => entry.from === session.id)
  return card(session.title, [
    line(stateGlyph(`card:${session.id}`, doing, live.background), [words(stateLabel(doing, live.background), "text-base"), fact(`Updated ${relativeTime(session.updatedAt)}`)]),
    !!session.repo && line(icon("folder"), [words(session.repo)]),
    !!session.branch && line(icon("branch"), [words(session.branch), session.worktree && fact("In a worktree")]),
    pull && line(itemMark({ kind: "pull", state: pull.state, isDraft: pull.isDraft }), [words(pull.title === session.title ? `#${pull.number}` : `#${pull.number} ${pull.title}`), words(pull.state === "MERGED" ? "Merged" : pull.state === "CLOSED" ? "Closed" : pull.isDraft ? "Draft" : "Open"), checks(pull.checks)]),
    chat && line(icon("comment"), [words(`Started from ${chat.title}`)]),
    started.length > 0 && line(icon("arrow-right"), [words(`Started ${started.map((entry) => entry.title).join(", ")}`)]),
  ])
}

const checks = (value: Parameters<typeof checkGlyph>[0]): Child => value !== "none" && muted(`${checkGlyph(value)} ${checkLabel(value)}`, { color: checkColor(value) })

/** A pull request or an issue: where it stands, who takes part, and how its description starts once that has been read. */
export function itemCard(item: Item): UiNode {
  const read = peek<PullDetail | IssueDetail>(`${item.kind}:${itemKey(item)}:item`)
  const pull = item.kind === "pull" ? item : undefined
  const stands = item.state === "MERGED" ? "Merged" : item.state === "CLOSED" ? "Closed" : pull?.isDraft ? "Draft" : "Open"
  const people = (pull?.contributors ?? []).map((person) => (person.login ? `@${person.login}` : person.name))
  const start = opening(read?.body)
  return card(item.title, [
    line(itemMark(item), [
      words(stands, "text-base"),
      fact(`${item.repo} #${item.number}`),
      !!item.author && fact(`@${item.author}`),
      fact(`Updated ${relativeTime(item.updatedAt)}`),
    ]),
    pull && line(icon("branch"), [words(`${pull.headRef} into ${pull.baseRef}`), diffStat(pull, false)]),
    pull &&
      (pull.checks !== "none" || !!reviewLabel(pull.reviewDecision)) &&
      line(icon("review"), [
        checks(pull.checks),
        !!reviewLabel(pull.reviewDecision) &&
          fact(reviewLabel(pull.reviewDecision), pull.reviewDecision === "APPROVED" ? "success" : pull.reviewDecision === "CHANGES_REQUESTED" ? "danger" : "muted"),
      ]),
    people.length > 1 && line(icon("comment"), [words(people.join(", "))]),
    !!item.labels?.length && facts(item.labels.map(label)),
    !!start && muted(start, { wrap: true, color: meaning("plain") }),
  ])
}

/** A repository: what it is for, and what is in it. */
export function repoCard(folder: Folder): UiNode {
  const { entry, repo, sessions } = folder
  const some = (value: number | undefined, one: string) => value !== undefined && fact(`${value} ${one}${value === 1 ? "" : "s"}`)
  return card(repo, [
    !!entry?.description && muted(entry.description, { wrap: true, color: meaning("plain") }),
    facts([
      entry?.isPrivate && fact("Private"),
      entry?.isFork && fact("Fork"),
      some(entry?.openPulls, "open pull request"),
      some(entry?.openIssues, "open issue"),
      some(sessions.length, "session"),
    ]),
    line(icon("folder"), [words(entry?.local ? entry.local.directory : `${repoName(repo)} is not on this computer`)]),
  ])
}
