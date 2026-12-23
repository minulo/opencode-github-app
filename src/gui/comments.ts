import ui from "@opencode/ui"
import { relativeTime } from "../shared/format"
import { clearText, editor, focusField, services, typed } from "./kit"
import { area, button, iconButton, muted, name, prose, rich, spacer, type Child } from "./parts"
import { keep, kept } from "./remember"

/** A box with a line around it: a comment, a thread, what stands before a merge. */
export const card = (children: Child[], props: UiFrameProps = {}): UiNode =>
  ui.frame({ direction: "col", w: "full", radius: 6, borderSides: [1, 1, 1, 1], border: "border-weak", gap: 4, px: 10, py: 8, ...props }, children)

export type CommentProps = {
  key: string
  repo: string
  author: string
  body: string
  time?: string
  url?: string
  /** What the author did, after their name: "commented". */
  note?: string
  /** Written on this page and not sent yet. */
  pending?: boolean
  onRemove?: () => void
}

/** One comment: who wrote it, when, and what, with a way to it on GitHub. */
export function comment(props: CommentProps): UiNode {
  const { url, onRemove } = props
  return card(
    [
      ui.row({ gap: 6, align: "center", w: "full", minH: 24 }, [
        rich([name(props.author), props.note && ` ${props.note}`], { wrap: false }),
        props.pending && muted("Pending", { color: "status-warning" }),
        props.time && muted(relativeTime(props.time), { color: "text-weaker" }),
        spacer(),
        url && iconButton("square-arrow-top-right", "Open on GitHub", { key: `${props.key}:open`, onPress: () => services().System.OpenExternal(url) }),
        onRemove && iconButton("trash", "Remove", { key: `${props.key}:remove`, onPress: onRemove }),
      ]),
      props.body.trim() ? prose(`${props.key}:body`, props.body, props.repo) : muted("No description."),
    ],
    { key: props.key, ...(props.pending ? { border: "status-warning" } : {}) },
  )
}

export type BoxProps = {
  placeholder?: string
  submit: string
  /** Sends the text. Answering `false`, now or later, says it was not sent, and the text stays in the box. */
  onSubmit: (body: string) => unknown
  onCancel?: () => void
  busy?: boolean
  /** A second thing the text can go to, such as closing the issue with it. It also runs with no text. */
  aside?: { label: (hasText: boolean) => string; run: (body: string) => unknown; busy?: boolean }
  /** A name for what is being written here. With one, the text is still in the box when the panel is set up again. */
  draft?: string
}

/** A box to write a comment in, with the button that sends it. */
export function commentBox(key: string, props: BoxProps): UiNode {
  const { draft, aside, onCancel } = props
  const text = editor(key, () => (draft ? (kept(draft) ?? "") : ""))
  const written = text.Text().trim() !== ""
  /** The box empties once the text has gone, and only if nothing else was typed while it went. */
  const send = async (go: (body: string) => unknown, body: string) => {
    const before = typed(key)
    if ((await go(body)) !== false && typed(key) === before) clearText(key)
  }
  const submit = () => {
    if (written && !props.busy) void send(props.onSubmit, typed(key))
  }
  return ui.col({ key: `${key}:box`, gap: 6, w: "full" }, [
    area(key, {
      label: props.placeholder ?? "Leave a comment (Markdown)",
      placeholder: props.placeholder ?? "Leave a comment (Markdown)",
      changed: (value) => {
        if (draft) keep(draft, value)
      },
      onSubmit: submit,
      ...(onCancel ? { onEscape: onCancel } : {}),
    }),
    ui.row({ gap: 8, align: "center", justify: "end", wrap: true, w: "full" }, [
      muted("Ctrl+Enter or ⌘↵ to submit", { color: "text-weaker", noWrap: true }),
      spacer(),
      onCancel && button("Cancel", { key: `${key}:cancel`, variant: "ghost", onPress: onCancel }),
      aside && button(aside.label(written), { key: `${key}:aside`, busy: !!aside.busy, onPress: () => void send(aside.run, typed(key).trim()) }),
      button(props.submit, { key: `${key}:submit`, variant: "contrast", busy: !!props.busy, disabled: !written, onPress: submit }),
    ]),
  ])
}

/** Puts the keyboard in a box that is about to be drawn. */
export function focusSoon(key: string) {
  task.delay(0.05, () => focusField(key))
}
