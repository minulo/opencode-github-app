import ui from "@opencode/ui"
import { errorMessage } from "../shared/errors"
import type { BranchPull, SessionEntry } from "../shared/types"
import { checkGlyph, checkLabel, relativeTime, repoName } from "../shared/format"
import { listRepo, newChat, newSession, pickNewSession } from "./actions"
import { addRepository } from "./add-repository"
import { repoCard, sessionCard } from "./cards"
import { focusField, load, local, mounted, onDark, services } from "./kit"
import { breathing, shimmering, spinning } from "./clock"
import { fade, point, pointAside, pointing, press } from "./motion"
import { sessionState, sessionTree, stateLabel, stateWords, type Background, type Folder, type SessionNode, type SessionState } from "./model"
import { HOME, type Route } from "./nav"
import {
  behind,
  button,
  count,
  empty,
  fact,
  facts,
  field,
  heading,
  icon,
  iconButton,
  icons,
  LIST_GUTTER,
  loading,
  meaning,
  menuButton,
  muted,
  overlay,
  problem,
  quiet,
  preview,
  row,
  rowName,
  scroll,
  spacer,
  text,
  title,
  type CardPlace,
  type Child,
  type Meaning,
} from "./parts"
import { tightList } from "./placement"
import { prefs, remember, setPrefs } from "./remember"
import { useState } from "./state"

/** The states whose mark is a character on a disc. The rest are drawn: a ring, an arc, a dot, a square, a tick. */
const STATE_MARKS: Partial<Record<SessionState, { mark: string; fill: Color }>> = {
  approval: { mark: "!", fill: "status-warning" },
  question: { mark: "?", fill: "status-info" },
  failed: { mark: "×", fill: "status-danger" },
}

/**
 * What a session's agent is doing, as a mark the eye finds in a list, named for screen readers. Each
 * state has a shape of its own, and only what is happening now or waiting for you moves. `key` is the place it is in:
 * what moves goes by the panel's one clock.
 */
export function stateGlyph(key: string, state: SessionState, background?: Background): UiNode {
  const label = stateLabel(state, background)
  const named = (props: UiBoxProps, children: Child[] = []) => ui.box({ w: 14, h: 14, center: true, shrink: false, radius: 7, role: "img", label, ...props }, children)
  const mark = STATE_MARKS[state]
  if (mark)
    return named({}, [
      // What waits for you has a halo that comes and goes, the only mark that asks for attention.
      state !== "failed" &&
        ui.box({ pin: { left: -4, top: -4 }, w: 22, h: 22, ...breathing(`${key}:${state}`, 0) }, [ui.box({ w: 22, h: 22, radius: 11, fill: mark.fill, opacity: 0.4 })]),
      ui.box({ pin: { left: 0, top: 0 }, w: 14, h: 14, radius: 7, fill: mark.fill }),
      ui.text(mark.mark, { size: 10, lineHeight: 14, weight: "bold", color: onDark() ? "#1B1B1B" : "#FFFFFF" }),
    ])
  switch (state) {
    case "working":
      return named({}, [spinning(`${key}:working`, icons.working, { size: 14, color: "text-base" })])
    case "background":
      return named({}, [
        ui.box({ w: 11, h: 11, radius: 6, center: true, border: "icon-weaker", borderWidth: 1.5 }, [ui.box({ w: 5, h: 5, radius: 3, fill: "text-base", ...breathing(`${key}:background`, 0.35) })]),
      ])
    case "stopped":
      return named({}, [ui.box({ w: 11, h: 11, radius: 6, center: true, border: "icon-weaker", borderWidth: 1.5 }, [ui.box({ w: 4, h: 4, radius: 1, fill: "icon-weak" })])])
    case "unread":
      return named({ fill: "status-success" }, [ui.icon("check", { size: 12, color: onDark() ? "#1B1B1B" : "#FFFFFF" })])
    case "done":
      return named({}, [ui.icon("check", { size: 14, color: "icon-weaker" })])
    default:
      return named({}, [ui.box({ w: 7, h: 7, radius: 4, border: "icon-weaker", borderWidth: 1.5 })])
  }
}

const WORDS_MEANING: Partial<Record<SessionState, Meaning>> = { approval: "warning", question: "info", failed: "danger", unread: "success" }

/** A state in words. What is running has no colour of its own; it moves instead. */
function stateWordsNode(key: string, state: SessionState, background?: Background): Child {
  const words = stateWords(state, background)
  if (!words) return undefined
  if (state === "working" || state === "background") return shimmering(`${key}:words`, words, quiet(), "text-base")
  return fact(words, WORDS_MEANING[state] ?? "muted")
}

/** Something in a row's line that opens what it names. It answers the pointer as a button does, and lines up as words do. */
const CHIP = {
  gap: 4,
  px: 4,
  ml: -4,
  mr: -4,
  radius: 4,
  align: "center",
  role: "button",
  focusable: true,
  hoverGroup: true,
  shrink: true,
  minW: 0,
  hover: "surface-hover",
  press: "surface-press",
  pressScale: 0.97,
} as const satisfies UiBoxProps

/** A line of facts that is cut at its end, with room at its start for the wash under a chip. */
const LINE: UiBoxProps = { wrap: false, clip: true, ml: -4, pl: 4 }

type PullTone = "open" | "draft" | "merged" | "closed"

const pullTone = (pull: BranchPull): PullTone => (pull.state === "MERGED" ? "merged" : pull.state === "CLOSED" ? "closed" : pull.isDraft ? "draft" : "open")

/**
 * The pull request of a session's branch: its number, and in words where it stands. A merged, closed or draft pull
 * request says so; an open one says how its checks are doing, or "Open" when it has none.
 */
function pullFact(key: string, pull: BranchPull, branch: string | undefined, onOpen: () => void): UiNode {
  const tone = pullTone(pull)
  const look: Record<PullTone, { icon: IconName; meaning: Meaning; word?: string }> = {
    open: { icon: icons.pull, meaning: "success" },
    draft: { icon: icons.draft, meaning: "muted", word: "Draft" },
    merged: { icon: icons.merged, meaning: "merged", word: "Merged" },
    closed: { icon: icons.closed, meaning: "danger", word: "Closed" },
  }
  // Checks matter while the pull request can still change.
  const checked = (tone === "open" || tone === "draft") && pull.checks !== "none"
  const word = look[tone].word ?? (checked ? undefined : "Open")
  const color = checkColor(pull.checks)
  const help = `Pull request #${pull.number} is ${tone === "draft" ? "a draft" : tone}.${pull.checks === "none" ? "" : ` ${checkLabel(pull.checks)}.`}${branch ? ` Branch ${branch}.` : ""}`
  return ui.row({ key, ...CHIP, label: help, onPress: onOpen }, [
    icon(look[tone].icon, meaning(look[tone].meaning), { size: 14 }),
    muted(`#${pull.number}`, { noWrap: true, tabular: true, hoverGroupColor: "text-strong" }),
    !!word && muted(word, { noWrap: true, hoverGroupColor: "text-strong" }),
    // Checks that are still running are the one thing here that moves.
    checked && ui.box({ shrink: false, ...(pull.checks === "pending" ? breathing(`${key}:pending`, 0.35) : {}) }, [muted(checkGlyph(pull.checks), { color, noWrap: true })]),
    checked && tone === "open" && !tightList() && title(checkLabel(pull.checks), { size: 12, color }),
  ])
}

/** The colour of a check's state: passed, failed, running, or none. */
export const checkMeaning = (state: string): Meaning => (state === "success" ? "success" : state === "failure" ? "danger" : state === "pending" ? "warning" : "muted")
export const checkColor = (state: string) => meaning(checkMeaning(state))

/** Archives a session, or restores it with `archived` false. Nothing is deleted, and the toast's Undo takes it back. */
export async function archiveSession(session: Pick<SessionEntry, "id" | "title">, archived = true): Promise<boolean> {
  const state = useState()
  const { Toast } = services()
  try {
    await state.gh().archiveSession({ sessionID: session.id, archived })
  } catch (error) {
    Toast.Show({ variant: "error", title: `Couldn't ${archived ? "archive" : "restore"} “${session.title}”`, description: errorMessage(error) })
    return false
  }
  void state.loadSessions(true)
  Toast.Show(
    archived
      ? {
          variant: "success",
          title: `Archived “${session.title}”`,
          description: "It is under Archived sessions until you restore it.",
          actions: [{ label: "Undo", run: () => void archiveSession(session, false) }],
        }
      : { variant: "success", title: `Restored “${session.title}”` },
  )
  return true
}

/** Beside the list, not over it, so the rows around the one pointed at can still be read. */
const beside = (): CardPlace => (services().Layout.PanelSidebar().side === "end" ? "left" : "right")

/**
 * A session: what its agent is doing, as a mark and in words, its title and branch, and its pull request. It opens
 * the session.
 */
export function sessionRow(place: string, session: SessionNode, options: { showRepo?: boolean; gutter?: number } = {}): UiNode {
  const state = useState()
  const live = state.live(session.id)
  const doing = sessionState(session, live)
  const key = `${place}:${session.id}`
  /** The chat that started this session, while it is in the list. */
  const chat = session.from ? state.sessions().find((entry) => entry.id === session.from) : undefined
  /** The sessions this chat started that are in the list, newest first. */
  const started = state.sessions().filter((entry) => entry.from === session.id)
  /** The pull request opens in its own session's panel, which comes on screen. */
  const openPull = (pull: BranchPull) => {
    if (live.current) return state.openPull(pull)
    const route: Route = { page: "pull", repo: pull.repo, number: pull.number }
    state.goIn(session.id, route)
    state.openSession(session.id)
  }
  const link = (id: string, mark: IconName, label: string, help: string, target: string) =>
    ui.row(
      {
        key: `${key}:${id}`,
        ...CHIP,
        label: help,
        onPress: () => state.openSession(target),
      },
      [icon(mark, "icon-weak", { size: 14 }), title(label, { size: 12, color: quiet(), hoverGroupColor: "text-strong" })],
    )

  const inTree = place === "list"
  // Most sessions without work of their own are on the default branch, so its name says nothing about this one.
  const usual = !!session.repo && !!session.branch && state.repositories()?.repos.find((entry) => entry.repo === session.repo)?.defaultBranch === session.branch
  // One quiet line, whatever the width. A pull request stands for its branch, whose name is then in its tooltip.
  const line: Child[] = [
    stateWordsNode(key, doing, live.background),
    options.showRepo !== false && !!session.repo && fact(repoName(session.repo)),
    session.pull
      ? pullFact(`${key}:pull`, session.pull, session.branch, () => openPull(session.pull!))
      : !!session.branch && !usual && title(session.branch, { size: 12, color: quiet() }),
  ].filter(Boolean)

  const alone = !line.length && !chat && !started.length
  const time = muted(relativeTime(session.updatedAt), { noWrap: true, tabular: true })
  return row({
    key,
    label: `${session.title}. ${stateLabel(doing, live.background)}`,
    gutter: options.gutter,
    selected: !!live.current,
    mark: stateGlyph(key, doing, live.background),
    onPress: () => state.openSession(session.id),
    card: () => sessionCard(session),
    ...(inTree ? { cardPlace: beside() } : {}),
    main: [
      ui.row({ gap: 8, align: "center", w: "full" }, [
        rowName(key, session.title, { selected: !!live.current, ...(doing === "unread" ? { color: "text-strong" } : {}) }),
        // With one line, Archive lies over the time.
        alone ? behind(key, [time]) : time,
      ]),
      line.length > 0 && facts(line, LINE),
      (chat || started.length > 0) &&
        facts(
          [
            chat && link("chat", "comment", "chat", `Started from the chat “${chat.title}”`, chat.id),
            ...started
              .slice(0, 2)
              .map((entry) =>
                link(
                  `started:${entry.id}`,
                  "arrow-right",
                  entry.repo ? repoName(entry.repo) : entry.title,
                  `Started “${entry.title}”${entry.repo ? ` in ${entry.repo}` : ""}`,
                  entry.id,
                ),
              ),
            started.length > 2 &&
              count(
                `+${started.length - 2}`,
                started
                  .slice(2)
                  .map((entry) => entry.title)
                  .join(", "),
              ),
          ],
          LINE,
        ),
      // It lies over the end of the last line, so nothing moves as it comes and goes. With one line it covers the time.
      overlay(
        [iconButton("archive", "Archive", { key: `${key}:archive`, onPress: () => void archiveSession(session) })],
        { right: -4, bottom: -2 },
        { row: key, h: 24, selected: !!live.current },
      ),
    ],
  })
}

/** Whether a group of the list is folded away, kept with the app's preferences, and the switch that folds it. */
function useFolded(id: string): [boolean, () => void] {
  const { collapsed } = prefs()
  const folded = collapsed.includes(id)
  return [folded, () => setPrefs({ collapsed: folded ? collapsed.filter((entry) => entry !== id) : [...collapsed, id] })]
}

type GroupHeaderProps = {
  key: string
  name: string
  icon: IconName
  folded: boolean
  /** Folds the group. A group with nothing in it has nothing to fold. */
  onToggle?: () => void
  label: Child[]
  card?: () => UiNode
  onOpen?: () => void
  selected?: boolean
  /** What stays at its end. */
  end?: Child
  /** What can be done with it, shown over its end while it is pointed at or has the keyboard. */
  actions?: Child[]
}

/**
 * A group's header: its icon folds it, its name opens its page, and its actions show while it is pointed at. The icon
 * then turns into an arrow that says which way it folds.
 */
function groupHeader(props: GroupHeaderProps): UiNode {
  const { key } = props
  const label = `${props.folded ? "Expand" : "Collapse"} ${props.name}`
  const open = props.onOpen ?? props.onToggle
  const { over } = pointing(key)
  const shows = props.onToggle ? fade(`${key}:over`, over) : 0
  const turned = fade(`${key}:open`, !props.folded)
  const header = ui.row(
    {
      key: `${key}:header`,
      w: "full",
      h: 30,
      pl: LIST_GUTTER - 6 - 4,
      pr: LIST_GUTTER - 6,
      gap: 4,
      align: "center",
      radius: 6,
      hoverGroup: true,
      hover: "surface-hover",
      onHover: (event) => point(key, !!event.entered),
      ...(props.selected ? { fill: "surface-selected" as const } : {}),
    },
    [
      ui.box(
        {
          key: `${key}:fold`,
          w: 24,
          h: 24,
          center: true,
          radius: 6,
          shrink: false,
          ...(props.onToggle
            ? {
                role: "button" as const,
                label,
                help: label,
                focusable: true,
                hover: "surface-hover" as const,
                press: "surface-press" as const,
                onHover: (event: UiEvent) => pointAside(key, !!event.entered),
                onPress: props.onToggle,
              }
            : { onPress: open }),
        },
        [ui.box({ opacity: 1 - shows }, [icon(props.icon)]), shows > 0 && ui.box({ pin: { left: 4, top: 4 }, opacity: shows, rotate: 90 * turned }, [icon("chevron-right", "icon-base")])],
      ),
      ui.row(
        {
          key: `${key}:open`,
          grow: 1,
          minW: 0,
          h: 28,
          gap: 6,
          align: "center",
          ...(props.onOpen ? { role: "button" as const, label: `Open ${props.name}`, focusable: true } : {}),
          onPress: () => {
            press(key)
            open?.()
          },
        },
        props.label,
      ),
      props.end,
      preview(key, props.card, beside()),
      // Over the end of the row, not beside it, so the name has the whole row while they are hidden.
      !!props.actions?.length && overlay(props.actions, { right: 0, top: 0 }, { row: key, h: 30, selected: !!props.selected }),
    ],
  )
  return ui.box({ key, w: "full", px: 6, pt: 2, shrink: false }, [header])
}

/** What a folded group's sessions are doing, most urgent first: what a session shows only while its row is there. */
const FOLDED_STATES: readonly SessionState[] = ["approval", "question", "working", "background", "failed", "unread"]

/** The mark of the most urgent session in a folded group, so that folding a repository away hides nothing that needs you. */
function foldedMark(key: string, sessions: readonly SessionNode[]): Child {
  const state = useState()
  const doing = sessions
    .map((session) => ({ session, live: state.live(session.id) }))
    .map(({ session, live }) => ({ state: sessionState(session, live), background: live.background }))
  for (const kind of FOLDED_STATES) {
    const found = doing.find((entry) => entry.state === kind)
    if (found) return stateGlyph(`${key}:folded`, kind, found.background)
  }
  return undefined
}

/**
 * A repository in the list, with its sessions under a header that folds them away. Its name opens the repository's
 * page, and the repository that page belongs to is highlighted, as in the Copilot app.
 */
function folderSection(folder: Folder): UiNode {
  const state = useState()
  const { System } = services()
  const repo = folder.repo
  const key = `folder:${repo}`
  const [folded, toggle] = useFolded(key)
  const none = !folder.sessions.length
  const [owner] = repo.split("/")
  const route = state.nav.route()
  // Its own page, or that of one of its pull requests or issues.
  const belongs = route.page !== "home" && route.repo === repo
  const local = folder.entry?.local
  // A repository with no sessions is its header alone.
  const shown = !folded && !none
  return ui.col({ key: `${key}:section`, w: "full", pb: shown ? 6 : 0, shrink: false, layout: true }, [
    groupHeader({
      key,
      name: repo,
      // A private repository keeps its lock; any other shows a folder, open while its sessions show.
      icon: folder.entry?.isPrivate ? "lock" : shown ? icons.folderOpen : "folder",
      folded,
      ...(none ? {} : { onToggle: toggle }),
      card: () => repoCard(folder),
      onOpen: () => state.open({ page: "repo", repo }),
      selected: belongs,
      // The name comes first: its owner has only the room that the name leaves.
      label: [rowName(key, repoName(repo), { hoverGroupColor: "text-strong", selected: belongs, covered: 50, after: owner })],
      end: folded && foldedMark(key, folder.sessions),
      actions: [
        iconButton("new-session", `New session in ${repoName(repo)}`, { key: `${key}:new`, onPress: () => newSession(repo) }),
        menuButton(`${key}:menu`, `Actions for ${repo}`, () => [
          { label: "Remove from the list", icon: "minus", run: () => void listRepo(repo, false) },
          { label: "Open on GitHub", icon: "square-arrow-top-right", run: () => System.OpenExternal(folder.entry?.url ?? `https://github.com/${repo}`) },
          { label: "Copy repository name", icon: "copy", run: () => System.CopyText(repo) },
          ...(local ? [{ label: "Copy checkout path", icon: "copy" as const, run: () => System.CopyText(local.directory) }] : []),
        ]),
      ],
    }),
    ...(shown ? folder.sessions.map((session) => sessionRow("list", session, { showRepo: false, gutter: LIST_GUTTER })) : []),
  ])
}

/** Chats: sessions in no repository, in a group like a repository's, whose + starts a new one. */
function chatsSection(chats: SessionNode[]): UiNode {
  const [folded, toggle] = useFolded("chats")
  const none = !chats.length
  const shown = !folded && !none
  return ui.col({ key: "chats:section", w: "full", pt: 6, pb: shown ? 6 : 0, shrink: false, layout: true }, [
    groupHeader({
      key: "chats",
      name: "Chats",
      icon: "comment",
      folded,
      ...(none ? {} : { onToggle: toggle }),
      label: [text("Chats", { hoverGroupColor: "text-strong" })],
      end: ui.box({ mr: -4, shrink: false, opacity: 0.65 + 0.35 * fade("chats:plus", pointing("chats").over) }, [
        iconButton("plus", "New chat, in no repository", { key: "chats:new", onPress: () => void newChat() }),
      ]),
    }),
    ...(shown ? chats.map((session) => sessionRow("list", session, { gutter: LIST_GUTTER })) : []),
  ])
}

/** Archived sessions, newest first, each with Restore. */
function archivedList(): Child[] {
  const state = useState()
  const [round, setRound] = local("archived:round", 0)
  const reload = () => setRound((value) => value + 1)
  mounted("archived", reload)
  const read = load("archived:list", `${round()}`, () => state.gh().sessions({ archived: true }))
  const sessions = read.latest?.sessions
  return [
    heading("Archived sessions", sessions?.length, LIST_GUTTER),
    !!read.error && problem("archived", "Couldn't load archived sessions.", errorMessage(read.error), reload),
    !sessions && !read.error && loading(),
    sessions?.length === 0 && empty("No archived sessions."),
    ...[...(sessions ?? [])]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((session) =>
        row({
          key: `archived:${session.id}`,
          label: session.title,
          gutter: LIST_GUTTER,
          mark: icon("archive", "icon-weak"),
          main: [
            rowName(`archived:${session.id}`, session.title),
            facts([
              fact(session.repo ? repoName(session.repo) : "Chat"),
              !!session.branch && title(session.branch, { size: 12, color: quiet() }),
              fact(relativeTime(session.updatedAt)),
            ]),
          ],
          end: [
            button("Restore", {
              key: `archived:${session.id}:restore`,
              variant: "ghost",
              icon: "outline-undo",
              onPress: () => void archiveSession(session, false).then((done) => done && reload()),
            }),
          ],
        }),
      ),
  ]
}

/**
 * The sessions, as in the Copilot app's sidebar: chats, then each repository in the list with its sessions, each
 * showing what its agent is doing and its pull request. Beside the page it has a header of its own and links to the
 * lists of pull requests and issues; in the home page's Sessions tab, which has those, it has neither.
 */
export function sessionList(beside: boolean): UiNode {
  const state = useState()
  const { Layout, Sessions } = services()
  const [archived, setArchived] = local("list:archived", false)
  // Beside the page, filtering is a button in the header, and its field shows only while it is on or something is
  // typed in it. In the home page's Sessions tab, which has no header, the field is always there.
  const [filtering, setFiltering] = local("list:filtering", false)
  const filter = state.hub.filter
  const fieldShown = !beside || filtering() || filter !== ""
  const fieldKey = "list:filter"

  mounted("list", () => {
    void state.loadSessions()
    const repositories = state.repositories()
    if (!repositories || Date.now() - repositories.fetchedAt > 60_000) void state.loadRepositories()
    if (!state.inbox()) void state.loadInbox()
  })

  const clearFilter = () => {
    state.clearFilter()
    setFiltering(false)
  }
  const toggleFilter = () => {
    if (fieldShown) return clearFilter()
    setFiltering(true)
    task.delay(0.05, () => focusField(fieldKey))
  }

  const search = () =>
    field(fieldKey, {
      label: "Filter sessions",
      placeholder: "Filter sessions",
      search: true,
      initial: () => state.hub.filter,
      changed: (value) => state.setHub({ filter: value }),
      onEscape: clearFilter,
    })
  const add = () => iconButton("folder-add-left", "Add repository", { key: "list:add", onPress: addRepository })
  const archive = () =>
    iconButton(archived() ? "arrow-left" : "archive", archived() ? "Back to sessions" : "Archived sessions", {
      key: "list:archived",
      onPress: () => setArchived(!archived()),
    })

  const tree = sessionTree({
    sessions: state.sessions(),
    repos: state.repositories()?.repos ?? [],
    added: state.settings()?.pinned,
    removed: state.settings()?.removed,
    pulls: state.branchPulls(),
    current: Sessions.Routed()?.id,
    filter,
  })

  const listShown = (view: "pulls" | "issues") => state.nav.route().page === "home" && (state.hub.view === "sessions" ? "pulls" : state.hub.view) === view
  const showList = (view: "pulls" | "issues") => {
    state.setHub({ view })
    remember("gha.hub.view", view)
    state.nav.go(HOME)
  }
  const reviews = state.inbox()?.reviewRequests.length ?? 0
  const link = (view: "pulls" | "issues", mark: IconName, label: string, value = 0) =>
    ui.box({ w: "full", px: 6 }, [
      ui.row(
        {
          key: `list:${view}`,
          w: "full",
          h: 30,
          px: LIST_GUTTER - 6,
          gap: 8,
          align: "center",
          radius: 6,
          role: "link",
          label,
          selected: listShown(view),
          hoverGroup: true,
          focusable: true,
          ...(listShown(view) ? { fill: "surface-selected" as const } : {}),
          hover: "surface-hover",
          press: "surface-press",
          onPress: () => showList(view),
        },
        [
          icon(mark, "icon-weak", { hoverGroupColor: "text-strong" }),
          text(label, { grow: 1, hoverGroupColor: "text-strong" }),
          value > 0 && count(value, `${value} waiting for your review`),
        ],
      ),
    ])

  return ui.col({ key: "sessions", w: "full", h: "full", minH: 0, grow: 1 }, [
    beside &&
      ui.row({ h: 44, pl: LIST_GUTTER - 4, pr: 8, gap: 2, align: "center", w: "full", shrink: false }, [
        iconButton("sidebar-active", "Hide sessions", { key: "list:toggle", onPress: () => Layout.TogglePanelSidebar() }),
        ui.box({ w: 4 }, []),
        text("Sessions", { noWrap: true, color: "text-strong" }),
        state.sessionsLoading() && ui.box({ pl: 6 }, [ui.loader({ size: 14 })]),
        spacer(),
        iconButton("magnifying-glass", fieldShown ? "Stop filtering" : "Filter sessions", {
          key: "list:filtering",
          pressed: fieldShown,
          onPress: toggleFilter,
        }),
        add(),
        archive(),
        iconButton("new-session", "New session", { key: "list:new", onPress: () => void pickNewSession() }),
      ]),
    fieldShown &&
      ui.row({ px: LIST_GUTTER, py: beside ? 4 : 10, gap: 6, align: "center", w: "full", shrink: false }, [
        search(),
        !beside && state.sessionsLoading() && ui.loader({ size: 14 }),
        !beside && add(),
        !beside && archive(),
      ]),
    scroll(
      archived() ? "list:archive-scroll" : "list:scroll",
      () =>
        archived()
          ? archivedList()
          : [
              beside && link("pulls", icons.pull, "Pull requests", reviews),
              beside && link("issues", icons.issue, "Issues"),
              !!state.repositoriesError() && problem("list:repositories", "Couldn't load your repositories.", state.repositoriesError(), () => void state.loadRepositories(true)),
              (tree.chats.length > 0 || !filter.trim()) && chatsSection(tree.chats),
              ...tree.folders.map(folderSection),
              !tree.chats.length &&
                !tree.folders.length &&
                (state.repositoriesLoading() || state.sessionsLoading()
                  ? loading()
                  : empty(filter.trim() ? `Nothing matches “${filter.trim()}”.` : "No sessions yet. Start one with New session, or add a repository.")),
            ],
      {},
      true,
    ),
  ])
}
