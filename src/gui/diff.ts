import ui from "@opencode/ui"
import type { DraftComment, PullFile, PullFiles, ReviewComment } from "../shared/types"
import { commentAnchor, parsePatch, type DiffLine } from "../shared/format"
import { comment, commentBox, focusSoon } from "./comments"
import { local, services, version, type Loaded } from "./kit"
import { button, count, diffStat, empty, GUTTER, icon, iconButton, loading, mono, muted, problem, spacer, title, type Child } from "./parts"
import { errorMessage } from "../shared/errors"
import { codeLine } from "./timeline"

const STATUS: Record<string, { letter: string; color: Color }> = {
  added: { letter: "A", color: "status-success" },
  removed: { letter: "D", color: "status-danger" },
  renamed: { letter: "R", color: "text-weak" },
  copied: { letter: "C", color: "text-weak" },
}

/** A diff longer than this is shown when asked for, and more files than this start folded. */
const LONG_DIFF = 1_500
const MANY_FILES = 25

/** A line comment while it is written: which file, and the side and line. */
const anchorKey = (side: "LEFT" | "RIGHT", line: number) => `${side}:${line}`

const parsed = new WeakMap<PullFile, DiffLine[]>()
/** A file's lines, worked out once for each answer from GitHub. */
function linesOf(file: PullFile) {
  let lines = parsed.get(file)
  if (!lines) parsed.set(file, (lines = parsePatch(file.patch)))
  return lines
}

export type FilesProps = {
  /** Starts the name of everything on this page. */
  at: string
  repo: string
  files: Loaded<PullFiles>
  /** Line comments that wait for the review they are sent with. */
  pending: readonly DraftComment[]
  onAdd: (comment: DraftComment) => void
  onRemove: (comment: DraftComment) => void
  onRetry: () => void
  url: string
}

function fileDiff(props: FilesProps, file: PullFile, open: boolean, onToggle: () => void): Child[] {
  const { System, Sessions, Workspace } = services()
  const session = Sessions.Routed()?.id
  const key = `${props.at}file:${file.path}:`
  const comments = (props.files.latest?.comments ?? []).filter((entry) => entry.path === file.path)
  const pending = props.pending.filter((entry) => entry.path === file.path)
  const status = STATUS[file.status] ?? { letter: "M", color: "status-warning" }
  const written = comments.length + pending.length

  const header = ui.row(
    {
      key: `${key}header`,
      gap: 8,
      px: GUTTER,
      h: 36,
      align: "center",
      w: "full",
      shrink: false,
      role: "button",
      label: `${open ? "Fold" : "Show"} ${file.path}`,
      help: file.path,
      focusable: true,
      hover: "surface-hover",
      press: "surface-press",
      onPress: onToggle,
    },
    [
      icon(open ? "chevron-down" : "chevron-right", "icon-weak"),
      mono(status.letter, { color: status.color, weight: "medium" }),
      title(`${file.previousPath ? `${file.previousPath} → ` : ""}${file.path}`, { mono: true, size: 12, grow: 1 }),
      written > 0 && ui.row({ gap: 4, align: "center", shrink: false, help: `${written} comment${written === 1 ? "" : "s"}` }, [icon("comment", "icon-weak", { size: 14 }), count(written)]),
      diffStat(file),
      session &&
        file.status !== "removed" &&
        iconButton("open-file", "Open the file", { key: `${key}open`, onPress: () => Workspace.OpenFile(session, file.path) }),
    ],
  )
  const frame = (children: Child[]) => [
    ui.frame({ direction: "col", key: `${key}file`, w: "full", shrink: false, borderSides: [0, 0, 1, 0], border: "border-weak" }, [header, ...(open ? children : [])]),
  ]
  if (!open) return frame([])

  const lines = linesOf(file)
  const [forced, setForced] = local(`${key}forced`, false)
  const [editing, setEditing] = local<string | undefined>(`${key}editing`, undefined)
  const anchors = lines.map((line) => {
    const anchor = commentAnchor(line)
    return anchor && { ...anchor, key: anchorKey(anchor.side, anchor.line) }
  })
  const known = new Set(anchors.map((anchor) => anchor?.key))
  const loose = comments.filter((entry) => entry.line === null || !known.has(anchorKey(entry.side, entry.line)))

  const card = (entry: ReviewComment) =>
    comment({ key: `${key}${entry.id}`, repo: props.repo, author: entry.author, body: entry.body, time: entry.createdAt, url: entry.url })
  const under = (name: string, children: Child[]) =>
    ui.frame({ direction: "col", key: `${key}${name}`, gap: 8, pl: 60, pr: GUTTER, py: 8, w: "full", fill: "surface-1", borderSides: [1, 0, 1, 0], border: "border-weak" }, children)

  const row = (index: number): UiNode => {
    const line = lines[index]
    const anchor = anchors[index]
    if (line.type === "hunk" || line.type === "meta")
      return ui.row({ w: "full", px: GUTTER, fill: "surface-1" }, [mono(line.text, { color: "text-weaker", noWrap: true, fadeOut: true, minW: 0, shrink: true })])
    const said = anchor ? comments.filter((entry) => entry.line !== null && anchorKey(entry.side, entry.line) === anchor.key) : []
    const waiting = anchor ? pending.filter((entry) => anchorKey(entry.side, entry.line) === anchor.key) : []
    const writing = !!anchor && editing() === anchor.key
    const box = `${key}write:${anchor?.key}`
    return ui.col({ w: "full" }, [
      ui.box({ w: "full", hoverGroup: true }, [
        codeLine(line.type, line.text, [
          mono(line.oldLine ?? "", { w: 40, textAlign: "end", color: "text-weaker", tabular: true }),
          mono(line.newLine ?? "", { w: 40, textAlign: "end", color: "text-weaker", tabular: true }),
          ui.box({ w: 24, h: 20, center: true, shrink: false }, [
            anchor &&
              ui.box(
                {
                  key: `${key}comment:${anchor.key}`,
                  revealOnHover: true,
                  w: 18,
                  h: 18,
                  radius: 4,
                  center: true,
                  fill: "surface-inverse",
                  role: "button",
                  label: `Comment on line ${anchor.line}`,
                  help: "Comment on this line",
                  focusable: true,
                  onPress: () => {
                    setEditing(anchor.key)
                    focusSoon(box)
                  },
                },
                [icon("plus-small", "bg-base", { size: 14 })],
              ),
          ]),
        ]),
      ]),
      (said.length > 0 || waiting.length > 0 || writing) &&
        under(`under:${anchor!.key}`, [
          ...said.map(card),
          ...waiting.map((entry, place) =>
            comment({ key: `${key}pending:${anchor!.key}:${place}`, repo: props.repo, author: "you", body: entry.body, pending: true, onRemove: () => props.onRemove(entry) }),
          ),
          writing &&
            commentBox(box, {
              submit: "Add to review",
              placeholder: "Comment on this line (Markdown)",
              onCancel: () => void setEditing(undefined),
              onSubmit: (body) => {
                props.onAdd({ path: file.path, side: anchor.side, line: anchor.line, body })
                setEditing(undefined)
              },
            }),
        ]),
    ])
  }

  return frame([
    !file.patch
      ? ui.row({ px: GUTTER, py: 12, gap: 8, align: "center" }, [
          muted("No diff to show (binary or too large)."),
          button("View on GitHub", { key: `${key}github`, variant: "ghost", onPress: () => System.OpenExternal(props.url) }),
        ])
      : lines.length > LONG_DIFF && !forced()
        ? ui.row({ px: GUTTER, py: 12, gap: 8, align: "center" }, [
            muted(`${lines.length} lines changed.`),
            button("Load diff", { key: `${key}load`, onPress: () => void setForced(true) }),
          ])
        : // OpenCode asks only for the lines on screen, however long the diff is.
          ui.virtualList({ key: `${key}lines`, w: "full", scrollY: false, count: lines.length, estimatedRowHeight: 20, version: version(), renderRow: row }),
    loose.length > 0 && under("loose", [muted("Comments on lines that changed since"), ...loose.map(card)]),
  ])
}

/** The files a pull request changes, each with its diff, the comments on its lines, and a way to add one. */
export function filesView(props: FilesProps): Child[] {
  const { latest, error } = props.files
  // What the reader opened or folded; the rest are open, or folded when there are many.
  const [chosen, setChosen] = local<Record<string, boolean>>(`${props.at}files`, {})
  const failed = error ? problem(`${props.at}files`, "Couldn't load the changes.", errorMessage(error), props.onRetry) : undefined
  if (!latest) return [failed ?? loading("Loading changes…")]
  const { files } = latest
  const isOpen = (path: string) => chosen()[path] ?? files.length <= MANY_FILES
  const setAll = (open: boolean) => setChosen(Object.fromEntries(files.map((file) => [file.path, open])))
  const total = files.reduce((sum, file) => ({ additions: sum.additions + file.additions, deletions: sum.deletions + file.deletions }), { additions: 0, deletions: 0 })
  return [
    failed,
    ui.frame({ direction: "row", px: GUTTER, h: 44, gap: 8, align: "center", w: "full", shrink: false, borderSides: [0, 0, 1, 0], border: "border-weak" }, [
      muted(`${files.length} file${files.length === 1 ? "" : "s"}`),
      diffStat(total),
      spacer(),
      button("Expand all", { key: `${props.at}expand`, variant: "ghost", onPress: () => void setAll(true) }),
      button("Collapse all", { key: `${props.at}collapse`, variant: "ghost", onPress: () => void setAll(false) }),
    ]),
    ...(files.length ? files.flatMap((file) => fileDiff(props, file, isOpen(file.path), () => void setChosen((all) => ({ ...all, [file.path]: !isOpen(file.path) })))) : [empty("No files changed.")]),
  ]
}
