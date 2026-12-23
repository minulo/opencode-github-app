import ui from "@opencode/ui"
import { focusField, editor, onDark, part, scrolled, services, version, type EditorHandlers } from "./kit"
import { EDGE, fade, point, pointAside, pointing, press, scrollsAlone, slide, stretch } from "./motion"
import { soften } from "../shared/colors"
import { linkify } from "./markdown"
import { parseUrl } from "./nav"
import { useState } from "./state"

/** What a box may hold. OpenCode draws an empty text as an empty line, so a missing part must not be one. */
export type Child = UiNode | false | null | undefined

/** The panel's own icons, from gui/icons. The rest of the names it uses are OpenCode's. */
export const icons = {
  pull: "github-app:pull",
  draft: "github-app:draft",
  merged: "github-app:merged",
  closed: "github-app:closed",
  issue: "github-app:issue",
  issueClosed: "github-app:issue-closed",
  newIssue: "github-app:new-issue",
  commit: "github-app:commit",
  agent: "github-app:agent",
  working: "github-app:working",
  folderOpen: "github-app:folder-open",
} as const satisfies Record<string, IconName>

/** Where everything on a page starts: titles, badges, buttons, tabs and searches line up on it. */
export const GUTTER = 16
/** The session list beside a page has less room, and starts further out. */
export const LIST_GUTTER = 12
/** How wide the session list is until its edge is dragged. */
export const LIST_WIDTH = 260

/** How strongly secondary text stands out from the page, as a contrast ratio: soft, and still easy to read. */
const QUIET = 4.7
let known: { at: string; color: HexColor } | undefined

/**
 * The colour of secondary text: a theme's own text, softened towards its page. A theme's weak text is often too faint
 * to read in a light typeface, and its strength differs from one theme to the next. This one is the same in all.
 */
export function quiet(): HexColor {
  const at = `${version()}|${onDark()}`
  if (known?.at !== at) {
    const { Theme } = services()
    known = { at, color: soften(Theme.Resolve("text-base"), Theme.Resolve("bg-base"), QUIET) }
  }
  return known.color
}

/**
 * What a colour says. Colour is for meaning: open and passed, failed, waiting for you, asked or linked, merged.
 * Nothing else has a hue.
 */
export type Meaning = "success" | "danger" | "warning" | "info" | "merged" | "muted" | "plain"

export function meaning(value: Meaning): Color {
  switch (value) {
    case "success":
      return "status-success"
    case "danger":
      return "status-danger"
    case "warning":
      return "status-warning"
    case "info":
      return "status-info"
    // OpenCode's themes have no purple of their own for text, so this one goes with a light page or a dark one.
    case "merged":
      return onDark() ? "#CDB2FB" : "#6A41B8"
    case "muted":
      return quiet()
    case "plain":
      return "text-base"
  }
}

/**
 * Text is 13 points on a 20-point line whatever the size, so a title, a branch and a time on one row share a baseline.
 * It has one weight. What is new or names the page is brighter or larger, and what matters less is `quiet`.
 */
export function text(content: string | number, props: UiTextProps = {}): UiNode {
  return ui.text(content, { size: 13, lineHeight: 20, color: "text-base", ...props })
}

export const muted = (content: string | number, props: UiTextProps = {}) => text(content, { size: 12, color: quiet(), ...props })
export const mono = (content: string | number, props: UiTextProps = {}) => muted(content, { mono: true, ...props })

/** Text in one paragraph with parts that differ, such as a name that stands out. */
export function rich(items: UiRichItem[], props: UiTextProps = {}): UiNode {
  return ui.rich(items, { size: 12, lineHeight: 20, color: quiet(), wrap: true, ...props })
}

export const name = (login: string): UiRichSegment => ({ text: `@${login}`, color: "text-base" })

/** One line of text. One too long for its place fades out at the edge. */
export function title(content: string, props: UiTextProps = {}): UiNode {
  return text(content, { noWrap: true, fadeOut: true, minW: 0, shrink: true, ...props })
}

/** A colour that fades to nothing, as the colours of a gradient. */
const fading = (color: Color): Color[] => {
  const solid = services().Theme.Resolve(color) as HexColor
  return [solid, `${solid.slice(0, 7)}00` as HexColor]
}

/** How wide the fade is where a name that has slid goes out of sight at its start, in points. */
const LEAD = 12

export type NameProps = UiTextProps & {
  selected?: boolean
  /** How much of the name's room the row's buttons lie over while the row is pointed at. */
  covered?: number
  /** Said more quietly after it, in the room it leaves. */
  after?: string
}

/**
 * The name on a row or a header. One too long for its place fades out at the edge, and slides to its end while the
 * row is pointed at, past whatever the row's buttons cover. The name of what is selected slides there and back by
 * itself. `key` is the row's, whose `onHover` tells `point`.
 */
export function rowName(key: string, content: string, { selected = false, covered = 0, after, ...props }: NameProps = {}): UiNode {
  const { over } = pointing(key)
  const { id, x, live, measured } = slide(key, over, selected)
  const words = { noWrap: true, ...props }
  const lead = { left: 0, top: 0, bottom: 0 }
  const wash = (color: Color) => ui.box({ pin: lead, w: LEAD, gradient: fading(color), angle: 90 })
  return ui.row({ key: `${key}:name`, grow: 1, minW: 0, h: props.lineHeight ?? 20, shrink: true, clip: true, ...(over && covered ? { pr: covered } : {}) }, [
    // This grows as it moves to the start, so that the text's own fade stays at the edge until its last letter is there.
    ui.row({ grow: 1, minW: 0, gap: 6, shrink: true, ...(x ? { ml: -x } : {}) }, [
      text(content, { fadeOut: true, minW: 0, shrink: true, ...words }),
      !!after && muted(after, { noWrap: true, fadeOut: true, w: 0, minW: 0, grow: 1 }),
    ]),
    x > 0 && ui.box({ pin: lead, w: LEAD, opacity: Math.min(1, x / LEAD) }, [wash("bg-base"), selected && wash("surface-selected"), over && wash("surface-hover")]),
    // Only the app knows how wide a text is. It says so of what can scroll, so an unseen copy of the name can.
    live &&
      ui.row(
        { key: `${key}:measure:${id}`, pin: { left: 0, top: 0, right: over ? covered : 0 }, h: 1, gap: 6, opacity: 0, scrollX: true, onScroll: (event) => measured(event.maxX ?? 0) },
        [text(content, { ...words, shrink: false }), !!after && muted(after, { noWrap: true, shrink: false })],
      ),
  ])
}

/** An icon is as quiet as the words beside it, unless its colour says something. */
export const icon = (value: IconName, color: Color = "icon-weak", props: UiIconProps = {}) => ui.icon(value, { size: 16, color, ...props })

export const spacer = () => ui.spacer({ grow: 1 })

export type ButtonProps = {
  key: string
  variant?: "neutral" | "contrast" | "ghost" | "danger"
  icon?: IconName
  /** Something it started is still running: it shows so, and can't be pressed again. */
  busy?: boolean
  disabled?: boolean
  onPress: () => void
}

/**
 * A button with words on it, in the panel and its dialogs. `contrast` is the filled one: the thing to do next, one to a
 * screen. OpenCode's own button has an edge and a shadow, which stand out from the panel's flat lists.
 */
export function button(label: string, props: ButtonProps): UiNode {
  const variant = props.variant ?? "neutral"
  const off = !!props.disabled || !!props.busy
  const ink: Color = variant === "contrast" ? "bg-base" : variant === "danger" ? "status-danger" : "text-base"
  return ui.row(
    {
      key: props.key,
      h: 28,
      px: 10,
      gap: 6,
      align: "center",
      radius: 6,
      shrink: false,
      role: "button",
      label,
      pressScale: 0.97,
      focusable: !off,
      disabled: off,
      opacity: off ? 0.5 : 1,
      ...(variant === "contrast"
        ? { fill: "surface-inverse" as const }
        : { ...(variant === "ghost" ? {} : { fill: "surface-2" as const }), hover: "surface-hover" as const, press: "surface-press" as const }),
      ...(off ? {} : { onPress: () => props.onPress() }),
    },
    [props.busy ? ui.loader({ size: 14 }) : props.icon && icon(props.icon, ink, { size: 14 }), text(label, { size: 12, color: ink, noWrap: true })],
  )
}

export type IconButtonProps = {
  key: string
  busy?: boolean
  disabled?: boolean
  pressed?: boolean
  onPress: () => void
}

/** A button that is an icon, named on hover and for screen readers. */
export function iconButton(name: IconName, label: string, props: IconButtonProps): UiNode {
  return props.busy
    ? ui.box({ key: props.key, w: 24, h: 24, center: true, shrink: false, role: "status", label }, [ui.loader({ size: 14 })])
    : ui.iconButton({
        key: props.key,
        icon: name,
        variant: "ghost",
        size: "small",
        label,
        help: label,
        disabled: !!props.disabled,
        ...(props.pressed ? { pressed: true } : {}),
        onPress: () => props.onPress(),
      })
}

export type Entry = { label: string; icon?: IconName; run: () => void } | "separator"

/** Opens a menu under the element called `anchor`, and runs what is chosen. */
export async function openMenu(anchor: string, label: string, entries: readonly Entry[]) {
  const picked = await services().Menu.OpenAsync({
    anchorKey: anchor,
    label,
    align: "end",
    items: entries.map((entry, index) =>
      entry === "separator" ? { kind: "separator" as const } : { kind: "item" as const, id: String(index), title: entry.label, ...(entry.icon ? { icon: entry.icon } : {}) },
    ),
  })
  const entry = picked ? entries[Number(picked)] : undefined
  if (entry && entry !== "separator") entry.run()
}

/** The button with three dots, which opens a menu. */
export function menuButton(key: string, label: string, entries: () => readonly Entry[]): UiNode {
  return ui.iconButton({
    key,
    icon: "outline-dots",
    variant: "ghost",
    size: "small",
    label,
    help: label,
    menuTrigger: true,
    onPress: () => void openMenu(key, label, entries()),
  })
}

/** A fact on a row's second line: words in the colour of what they say, with a line of help. No box around it. */
export function fact(content: string, tone: Meaning = "muted", props: UiTextProps & { icon?: IconName } = {}): UiNode {
  const { icon: mark, help, key, ...rest } = props
  const words = muted(content, { noWrap: true, color: meaning(tone), ...rest })
  if (!mark && !help) return words
  return ui.row({ ...(key ? { key } : {}), gap: 4, align: "center", ...(help ? { help } : {}), shrink: !!rest.shrink, minW: 0 }, [
    mark && icon(mark, meaning(tone), { size: 14 }),
    words,
  ])
}

/** How many of something there are, beside its name. */
export const count = (value: number | string, help?: string) => muted(value, { tabular: true, ...(help ? { help } : {}) })

/** Tabs across the top of a page, the one on screen with a line under it. */
export function tabs<Id extends string>(
  key: string,
  value: Id,
  entries: ReadonlyArray<{ id: Id; label: string; badge?: string | number; tone?: Meaning; help?: string }>,
  onPick: (id: Id) => void,
): UiNode {
  return ui.frame(
    { direction: "row", key, gap: 4, px: GUTTER - 8, borderSides: [0, 0, 1, 0], border: "border-weak", shrink: false, role: "group", scrollX: true, w: "full" },
    entries.map((entry) => {
      const on = entry.id === value
      return ui.frame(
        {
          key: `${key}:${entry.id}`,
          direction: "row",
          h: 36,
          px: 8,
          gap: 6,
          align: "center",
          shrink: false,
          role: "tab",
          // OpenCode's `selected` would fill the tab. Here the line under it says so, and its name does for screen readers.
          label: on ? `${entry.label}, selected` : entry.label,
          focusable: true,
          hoverGroup: true,
          borderSides: [0, 0, 2, 0],
          border: on ? "text-strong" : "#00000000",
          onPress: () => onPick(entry.id),
        },
        [
          text(entry.label, { noWrap: true, color: on ? "text-strong" : quiet(), hoverGroupColor: "text-strong" }),
          entry.badge !== undefined &&
            entry.badge !== "" &&
            muted(entry.badge, {
              noWrap: true,
              tabular: true,
              color: entry.tone && entry.tone !== "muted" ? meaning(entry.tone) : quiet(),
              ...(entry.help ? { help: entry.help } : {}),
            }),
        ],
      )
    }),
  )
}

/** A choice of a few lists, as in the Copilot app: the chosen one is filled in. */
export function chips<Id extends string>(key: string, value: Id, entries: ReadonlyArray<{ id: Id; label: string }>, onPick: (id: Id) => void): UiNode {
  return ui.row(
    { key, gap: 4, wrap: true, role: "group", align: "center" },
    entries.map((entry) => {
      const on = entry.id === value
      return ui.row(
        {
          key: `${key}:${entry.id}`,
          h: 26,
          px: 9,
          radius: 6,
          align: "center",
          maxW: 240,
          role: "tab",
          label: entry.label,
          selected: on,
          focusable: true,
          ...(on ? { fill: "surface-selected" as const } : {}),
          hover: "surface-hover",
          press: "surface-press",
          hoverGroup: true,
          onPress: () => onPick(entry.id),
        },
        [title(entry.label, { size: 12, color: on ? "text-strong" : quiet(), hoverGroupColor: "text-strong" })],
      )
    }),
  )
}

export type FieldOptions = EditorHandlers & {
  label: string
  placeholder?: string
  initial?: string | (() => string)
  disabled?: boolean
  onSubmit?: (text: string) => void
  /** Runs on Escape. Without it, Escape goes to whatever the field is in. */
  onEscape?: () => void
}

/** One line of text to type. */
export function field(key: string, options: FieldOptions & { search?: boolean }): UiNode {
  const content = editor(key, options.initial, {
    ...(options.changed ? { changed: options.changed } : {}),
    pressed: (pressed) => {
      if (pressed === "Escape") options.onEscape?.()
      options.pressed?.(pressed)
    },
  })
  return ui.field({
    key,
    editor: content,
    grow: 1,
    minW: 0,
    label: options.label,
    disabled: !!options.disabled,
    ...(options.placeholder ? { placeholder: options.placeholder } : {}),
    ...(options.search ? { icon: "magnifying-glass" as const, clearable: content.Text() !== "" } : {}),
    ...(options.onEscape ? { keys: ["Escape"] } : {}),
    ...(options.onSubmit ? { onSubmit: () => options.onSubmit!(content.Text()) } : {}),
  })
}

/** A box for a few lines of Markdown. Enter starts a new line; Ctrl+Enter, or Command+Enter on a Mac, submits. */
export function area(key: string, options: FieldOptions & { h?: number }): UiNode {
  const content = editor(key, options.initial, {
    ...(options.changed ? { changed: options.changed } : {}),
    pressed: (pressed) => {
      if (pressed === "Escape") options.onEscape?.()
      options.pressed?.(pressed)
    },
  })
  const box = ui.field({
    key,
    editor: content,
    multiline: true,
    w: "full",
    minH: options.h ?? 80,
    maxH: Math.max(options.h ?? 80, 280),
    label: options.label,
    disabled: !!options.disabled,
    ...(options.placeholder ? { placeholder: options.placeholder } : {}),
    ...(options.onEscape ? { keys: ["Escape"] } : {}),
    ...(options.onSubmit ? { onSubmit: () => options.onSubmit!(content.Text()) } : {}),
  })
  // The app takes a press only on the lines of text, so an empty box is covered with something to press as a whole.
  const cover = content.Text() === "" && !options.disabled && ui.box({ key: `${key}:cover`, pin: { left: 0, top: 0, right: 0, bottom: 0 }, onPress: () => focusField(key) })
  // One with more lines than it shows scrolls by itself, so a list around it leaves it the wheel.
  return ui.box({ w: "full", onHover: (event) => scrollsAlone(key, !!event.entered) }, [box, cover])
}

/** What stands in for a list or a page that has nothing to show. */
export const empty = (content: string) => ui.row({ px: GUTTER, py: 16, w: "full" }, [muted(content, { wrap: true })])

export const loading = (label = "Loading") => ui.row({ w: "full", py: 32, justify: "center", role: "status", label }, [ui.loader({ size: 20 })])

/** Something that could not be loaded or done: what, why, and another try. */
export function problem(key: string, what: string, why?: string, onRetry?: () => void, more?: string): UiNode {
  return ui.col({ px: GUTTER, py: 16, gap: 6, w: "full", align: "start", role: "alert" }, [
    text(what, { wrap: true }),
    why && muted(why, { wrap: true, selectable: true }),
    more && muted(more, { wrap: true, selectable: true }),
    onRetry && ui.box({ pt: 4 }, [button("Try again", { key: `${key}:retry`, onPress: onRetry })]),
  ])
}

/** The name of a group in a list, with how many it has. */
export function heading(label: string, value?: number, gutter = GUTTER): UiNode {
  return ui.row({ px: gutter, pt: 12, pb: 4, gap: 6, align: "center", role: "heading", label }, [muted(label), value !== undefined && count(value)])
}

/**
 * A scrolling part of a view. When another session comes on screen it stays where it was: `same` says that it is the
 * same part in every session, such as the session list.
 *
 * OpenCode can't be told where to scroll to, only to stay at the bottom. So a part that is made anew is first drawn just
 * long enough for its bottom to be the place it was at: an empty stretch as tall as what is above that place, then one
 * view, which shows the content from that place on. From the next drawing on the content has its own length again.
 */
export function scroll(key: string, children: () => Child[], props: UiBoxProps = {}, same = false): UiNode {
  const { id, y, returning, moved } = scrolled(key, same)
  const { offset, above, below, scrolled: follow, wheel } = stretch(id)
  const edge = (side: "top" | "bottom", h: number, more: number) =>
    !returning &&
    more > 0.5 &&
    ui.box({
      key: side,
      pin: { left: 0, right: 0, [side]: 0 },
      h,
      opacity: Math.min(1, more / EDGE),
      gradient: fading("bg-base"),
      angle: side === "top" ? 180 : 0,
    })
  return ui.canvas({ key: `${key}:edge`, grow: 1, minH: 0, w: "full", ...(wheel ? { onScroll: wheel } : {}) }, [
    ui.col(
      {
        key,
        grow: 1,
        minH: 0,
        w: "full",
        h: "full",
        scrollY: true,
        stickBottom: returning,
        onScroll: (event) => {
          moved(event.y ?? 0)
          if (!returning) follow(event.y ?? 0, event.maxY)
        },
      },
      [
        returning && ui.box({ key: "above", w: "full", h: y, shrink: false }, []),
        ui.col({ key: "view", w: "full", shrink: false, offset: { x: 0, y: offset }, ...(returning ? { h: "full", clip: true } : {}) }, [
          ui.col({ key: "content", w: "full", shrink: false, ...(returning ? { pin: { top: -y, right: 0, left: 0 } } : {}) }, [
            part(key, () => ui.col({ w: "full", pb: 16, ...props }, children())),
          ]),
        ]),
      ],
    ),
    edge("top", 12, above),
    edge("bottom", 24, below),
  ])
}

export type RowProps = {
  key: string
  label: string
  /** What the row is, at its start. */
  mark: UiNode
  /** Its lines. */
  main: Child[]
  /** What stays at its end. */
  end?: Child[]
  /** What can be done with it: shown over its end while it is hovered or has the keyboard, so nothing moves. */
  actions?: Child[]
  onPress?: () => void
  /** Runs as the pointer comes over it, and with `false` as it leaves. */
  onHover?: (entered: boolean) => void
  selected?: boolean
  gutter?: number
  /** What a card beside the row says of it, once the pointer has rested on it. */
  card?: () => UiNode
  cardPlace?: CardPlace
}

/** Something the row's buttons lie over: it goes while they show, so that none of it is seen beside them. */
export function behind(key: string, children: Child[]): UiNode {
  return ui.row({ gap: 8, align: "center", shrink: false, opacity: 1 - fade(`${key}:behind`, pointing(key).over) }, children)
}

/** The arrow of something that folds: it turns down as that opens. */
export const arrow = (key: string, open: boolean) => ui.box({ shrink: false, rotate: 90 * fade(`${key}:arrow`, open) }, [icon("chevron-right", "icon-base")])

/** Beside which edge of a row its card shows. The app turns it over when there is no room there. */
export type CardPlace = "below" | "left" | "right"

/** The card of the row called `key`, once the pointer has rested on it. It belongs in the row, whose edge it hangs from. */
export function preview(key: string, card: (() => UiNode) | undefined, place: CardPlace = "below"): Child {
  if (!card || !pointing(key).rested) return undefined
  const [pin, side, gap]: [UiPin, Side, number] =
    place === "left" ? [{ left: 0, top: 0 }, "left", 10] : place === "right" ? [{ right: 0, top: 0 }, "right", 10] : [{ left: 26, bottom: 0 }, "bottom", 6]
  return ui.tooltip({ key: `${key}:card`, pin, side, align: "start", gap, open: true }, [ui.box({ w: 1, h: 1 }), card()])
}

/**
 * What can be done with a row, laid over its end while the row is pointed at or has the keyboard. It hides what it
 * lies on, in the row's own colour, and takes no room while it is hidden.
 */
export function overlay(children: Child[], pin: UiBoxProps["pin"], look: { row: string; h: number; selected?: boolean; plain?: boolean }): UiNode {
  const actions = ui.row({ h: look.h, px: 2, gap: 2, align: "center", radius: 6, ...(look.plain ? {} : { fill: "surface-hover" as const }) }, children)
  return ui.box({ pin, revealOnHover: true, radius: 6, fill: "bg-base", onHover: (event) => pointAside(look.row, !!event.entered) }, [
    look.selected ? ui.box({ radius: 6, fill: "surface-selected" }, [actions]) : actions,
  ])
}

/** A row of a list: a mark, a title over a line of facts, and what can be done with it. */
export function row(props: RowProps): UiNode {
  const gutter = props.gutter ?? GUTTER
  const inset = 6
  const hears = (event: UiEvent) => {
    point(props.key, !!event.entered)
    props.onHover?.(!!event.entered)
  }
  return ui.box({ key: props.key, w: "full", px: inset, shrink: false }, [
    ui.row(
      {
        key: `${props.key}:row`,
        w: "full",
        px: gutter - inset,
        py: 6,
        gap: 8,
        align: "start",
        radius: 6,
        hoverGroup: true,
        label: props.label,
        ...(props.selected ? { fill: "surface-selected" as const, selected: true } : {}),
        onHover: hears,
        ...(props.onPress
          ? {
              role: "button" as const,
              focusable: true,
              hover: "surface-hover" as const,
              press: "surface-press" as const,
              onPress: () => (press(props.key), props.onPress!()),
            }
          : { role: "listitem" as const }),
      },
      [
        ui.box({ w: 16, h: 20, center: true, shrink: false }, [props.mark]),
        ui.col({ grow: 1, minW: 0, shrink: true }, props.main),
        ...(props.end ?? []),
        preview(props.key, props.card, props.cardPlace),
        props.actions && overlay(props.actions, { right: 6, top: 6 }, { row: props.key, h: 28, selected: !!props.selected }),
      ],
    ),
  ])
}

/** The line of facts under a row's title. */
export const facts = (children: Child[], props: UiBoxProps = {}) => ui.row({ gap: 8, align: "center", wrap: true, minW: 0, w: "full", ...props }, children.filter(Boolean))

/** Lines added and deleted. */
export function diffStat(change: { additions: number; deletions: number }, help = true): UiNode {
  const lines = `${change.additions} line${change.additions === 1 ? "" : "s"} added, ${change.deletions} removed`
  return ui.row({ gap: 5, align: "center", shrink: false, ...(help ? { help: lines } : {}), label: lines }, [
    muted(`+${change.additions}`, { color: "status-success", tabular: true, noWrap: true }),
    muted(`−${change.deletions}`, { color: "status-danger", tabular: true, noWrap: true }),
  ])
}

/**
 * Markdown from GitHub, shown as GitHub shows it: `#12` is a link, and a link to an issue or pull request opens in
 * the panel. Any other link opens in the browser.
 */
export function prose(key: string, source: string, repo: string): UiNode {
  return ui.markdown({
    key,
    source: linkify(source, repo),
    // Text to read, not to scan, is a step larger on a taller line.
    size: "large",
    w: "full",
    selectable: true,
    onLink: (event) => {
      const href = event.href
      if (!href) return
      const route = parseUrl(href)
      // Holding Ctrl or Command asks for the browser, as it does on a link anywhere else.
      if (route && !event.mod) useState().nav.go(route)
      else if (/^https?:/.test(href)) services().System.OpenExternal(href)
    },
  })
}

/** A label's own colour, at a lightness that can be seen on a light page or a dark one. */
export function labelColor(hex: string, dark: boolean): HexColor {
  const match = hex.replace(/^#/, "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
  if (!match) return "#888888"
  const [red, green, blue] = [match[1], match[2], match[3]].map((part) => {
    const value = parseInt(part, 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  // To OKLab, a scale of lightness as the eye sees it, and back with another lightness and a hue no stronger than needed.
  const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
  const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
  const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const strength = Math.hypot(a, b)
  const scale = strength ? Math.min(strength, dark ? 0.13 : 0.15) / strength : 0
  const light = dark ? 0.72 : 0.6
  const l2 = (light + 0.3963377774 * a * scale + 0.2158037573 * b * scale) ** 3
  const m2 = (light - 0.1055613458 * a * scale - 0.0638541728 * b * scale) ** 3
  const s2 = (light - 0.0894841775 * a * scale - 1.291485548 * b * scale) ** 3
  const channels = [
    4.0767416621 * l2 - 3.3077115913 * m2 + 0.2309699292 * s2,
    -1.2684380046 * l2 + 2.6097574011 * m2 - 0.3413193965 * s2,
    -0.0041960863 * l2 - 0.7034186147 * m2 + 1.707614701 * s2,
  ].map((value) => {
    const clipped = Math.min(1, Math.max(0, value))
    const encoded = clipped <= 0.0031308 ? clipped * 12.92 : 1.055 * clipped ** (1 / 2.4) - 0.055
    return Math.round(encoded * 255)
      .toString(16)
      .padStart(2, "0")
  })
  return `#${channels.join("").toUpperCase()}`
}

/** A label: a dot in its colour, and its name. */
export const label = (value: { name: string; color: string }) =>
  ui.row({ gap: 5, align: "center", shrink: false }, [
    ui.box({ w: 7, h: 7, radius: 4, fill: labelColor(value.color, onDark()), shrink: false }),
    muted(value.name, { noWrap: true }),
  ])
