import ui from "@opencode/ui"
import { spinning } from "./clock"
import type { AgentMergeJob, Item, ItemRef, Label, Person, PullSummary, SessionLink } from "../shared/types"
import { itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS, agentMergeTone, checkGlyph, checkLabel, relativeTime, repoName, reviewLabel } from "../shared/format"
import { startSession } from "./actions"
import { itemCard } from "./cards"
import { services, warm } from "./kit"
import { fade, pointing } from "./motion"
import {
  behind,
  count,
  diffStat,
  fact,
  facts,
  icon,
  iconButton,
  icons,
  label,
  meaning,
  menuButton,
  muted,
  quiet,
  row,
  rowName,
  title,
  type Child,
  type Entry,
  type Meaning,
} from "./parts"
import { checkColor } from "./sessions"
import { useState } from "./state"

/** What a pull request or issue is, as GitHub's mark for it in the colour of its state. */
export function itemMark(item: Pick<Item, "kind" | "state"> & { isDraft?: boolean }, size = 16): UiNode {
  const [mark, tone]: [IconName, Meaning] =
    item.kind === "issue"
      ? item.state === "OPEN"
        ? [icons.issue, "success"]
        : [icons.issueClosed, "merged"]
      : item.state === "MERGED"
        ? [icons.merged, "merged"]
        : item.state === "CLOSED"
          ? [icons.closed, "danger"]
          : item.isDraft
            ? [icons.draft, "muted"]
            : [icons.pull, "success"]
  return icon(mark, meaning(tone), { size })
}

/** A pull request's or issue's labels in their colours: the first three, then how many more, named on hover. */
export function labels(values: readonly Label[]): Child[] {
  const rest = values.slice(3)
  return [...values.slice(0, 3).map(label), rest.length > 0 && count(`+${rest.length}`, rest.map((value) => value.name).join(", "))]
}

function initials(person: Person) {
  const words = (person.login ?? person.name)
    .replace(/\[bot\]$/, "")
    .split(/[\s._-]+/)
    .filter(Boolean)
  return (words.length > 1 ? words[0]![0]! + words[1]![0]! : (words[0] ?? "?").slice(0, 2)).toUpperCase()
}

/** A person's picture; their initials when it has none, or until it loads. */
export function avatar(person: Person, size = 18): UiNode {
  const letters = ui.box({ w: size, h: size, radius: size / 2, center: true, fill: "surface-3", shrink: false }, [
    muted(initials(person), { size: Math.round(size * 0.45), lineHeight: size }),
  ])
  if (!person.avatar) return letters
  return ui.image({ src: person.avatar, w: size, h: size, radius: size / 2, fit: "cover" }, letters)
}

/** The people who worked on a pull request's branch: three faces that overlap, and make room for each other while the row is pointed at, then how many more. */
export function facepile(key: string, people: readonly Person[]): Child {
  if (!people.length) return undefined
  const apart = fade(`${key}:faces`, pointing(key).over)
  const names = people.map((person) => (person.login ? `@${person.login}` : person.name)).join(", ")
  const rest = people.length - 3
  return ui.row({ align: "center", shrink: false, role: "img", label: `Worked on by ${names}`, h: 20 }, [
    ...people
      .slice(0, 3)
      .map((person, index) => ui.box({ radius: 11, w: 22, h: 22, center: true, fill: "bg-base", shrink: false, ...(index ? { ml: -8 + 5 * apart } : {}) }, [avatar(person)])),
    rest > 0 && ui.box({ ml: 2 }, [count(`+${rest}`)]),
  ])
}

const reviewMeaning = (decision: string | null): Meaning => (decision === "APPROVED" ? "success" : decision === "CHANGES_REQUESTED" ? "danger" : "muted")

/** How much of a row's name its two buttons lie over, when the row has nothing at its end. */
const COVER = 54
/** About how wide a pull request's faces and changed lines are at the end of its row, with the room before them. */
function endWidth(pull: PullSummary) {
  const people = pull.contributors?.length ?? 0
  const faces = people ? 22 + 14 * (Math.min(people, 3) - 1) + (people > 3 ? 20 : 0) + 8 : 0
  return faces + 8 + 5 + 7 * `+${pull.additions}-${pull.deletions}`.length
}

/** Opens a pull request's or an issue's page. */
export function openItem(item: ItemRef & { kind: "pull" | "issue"; title?: string }) {
  const state = useState()
  if (item.kind === "pull") state.openPull(item)
  else state.openIssue(item)
}

/** A pull request or issue in a list. It opens its page; its session, or a way to start one, shows on hover. */
export function itemRow(place: string, item: Item, options: { link?: SessionLink; showRepo?: boolean } = {}): UiNode {
  const state = useState()
  const { System } = services()
  const key = `${place}:${itemKey(item)}`
  const session = options.link?.sessionID
  const start = (intent?: "work" | "review") => startSession(item, intent)
  const menu = (): Entry[] => [
    { label: "Open", icon: "open-file", run: () => openItem(item) },
    ...(session ? [{ label: "Go to session", icon: "window-cursor" as const, run: () => state.openSession(session) }] : []),
    { label: item.kind === "issue" ? "Work on it in a new session" : "Continue it in a new session", icon: "new-session", run: () => start("work") },
    ...(item.kind === "pull" ? [{ label: "Review it with the agent", icon: "review" as const, run: () => start("review") }] : []),
    "separator",
    { label: "Open on GitHub", icon: "square-arrow-top-right", run: () => System.OpenExternal(item.url) },
    { label: "Copy link", icon: "copy", run: () => System.CopyText(item.url) },
  ]
  const pull = item.kind === "pull" ? item : undefined
  return row({
    key,
    label: `${item.title} #${item.number}`,
    mark: itemMark(item),
    onPress: () => openItem(item),
    // The page's own name for what it reads: see `itemPage`.
    onHover: (entered) =>
      warm(`${item.kind}:${itemKey(item)}:item`, entered, () => {
        const ref = { repo: item.repo, number: item.number }
        return item.kind === "pull" ? state.gh().pull(ref) : state.gh().issue(ref)
      }),
    main: [
      rowName(key, item.title, { covered: pull ? Math.max(0, COVER - endWidth(pull)) : COVER }),
      facts([
        fact(`${options.showRepo === false ? "" : `${repoName(item.repo)} `}#${item.number}`),
        pull && pull.checks !== "none" && muted(checkGlyph(pull.checks), { color: checkColor(pull.checks) }),
        !!pull?.author && fact(`@${pull.author}`),
        fact(relativeTime(item.updatedAt)),
        !!pull && !!reviewLabel(pull.reviewDecision) && fact(reviewLabel(pull.reviewDecision), reviewMeaning(pull.reviewDecision)),
        pull?.isDraft && fact("Draft"),
        ...labels(item.labels ?? []),
        options.link && fact(session ? "session" : "worktree", "muted", { icon: "outline-worktree", help: options.link.branch }),
      ]),
    ],
    end: pull ? [facepile(key, pull.contributors ?? []), behind(key, [diffStat(pull)])] : [],
    card: () => itemCard(item),
    actions: [
      session
        ? iconButton("window-cursor", "Go to session", { key: `${key}:session`, onPress: () => state.openSession(session) })
        : iconButton("new-session", item.kind === "issue" ? "Work on it in a new session" : "Start a session from it", { key: `${key}:start`, onPress: () => start() }),
      menuButton(`${key}:menu`, "More actions", menu),
    ],
  })
}

/** A pull request Agent Merge is carrying to its merge. */
export function jobRow(job: AgentMergeJob): UiNode {
  const state = useState()
  const key = `job:${itemKey(job)}`
  const tone = agentMergeTone(job) ?? "muted"
  const busy = job.status === "fixing" || job.status === "merging"
  return row({
    key,
    label: `${job.title}. ${AGENT_MERGE_LABELS[job.status]}`,
    mark: busy ? spinning(key, icons.working, { size: 16, color: meaning(tone) }) : icon(icons.agent, meaning(tone)),
    onPress: () => state.openPull(job),
    main: [
      rowName(key, job.title, { covered: 28 }),
      facts([fact(`${repoName(job.repo)} #${job.number}`), fact(AGENT_MERGE_LABELS[job.status], tone), title(job.detail, { size: 12, color: quiet() })], { wrap: false }),
    ],
    actions: [iconButton("window-cursor", "Go to session", { key: `${key}:session`, onPress: () => state.openSession(job.sessionID) })],
  })
}
