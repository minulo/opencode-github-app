import ui from "@opencode/ui"
import { panel } from "./frame"
import { app, forget, leave, local, services, surface, version, type Setter } from "./kit"
import { muted, text, type Child } from "./parts"

/** What a dialog's content is drawn with. */
export type DialogView = {
  /** Starts the name of everything that belongs to this one opening of the dialog. */
  key: string
  close: () => void
}

type Size = "form" | "list"

type Opened = { size: Size; key: string; draw: (view: DialogView) => UiNode }

let opened: Opened | undefined
let made = 0

/** Lets go of what a dialog that is gone had typed in it. */
function clear(dialog: Opened) {
  if (opened === dialog) opened = undefined
  leave(dialog.key)
  forget(dialog.key)
}

/** Opens a dialog of the panel's own, in place of any other it has open. */
export function openDialog(size: Size, draw: (view: DialogView) => UiNode) {
  if (opened) clear(opened)
  opened = { size, key: `dialog${++made}:`, draw }
  services().Dialog.Open(size)
}

/** OpenCode wants to know every dialog beforehand, so there is one of each size, which shows whatever was opened last. */
export function addDialogs() {
  const { Dialog } = services()
  const sizes: ReadonlyArray<{ id: Size; size: DialogSize }> = [
    { id: "form", size: "normal" },
    { id: "list", size: "large" },
  ]
  for (const { id, size } of sizes) {
    app().AddDialog({
      id,
      title: "GitHub",
      size,
      render: (view) => {
        const dialog = opened
        if (dialog?.size !== id) return undefined
        return view.Memo(dialog.key, `${version()}|${view.dark}`, () =>
          surface(dialog.key, view.dark, () =>
            dialog.draw({
              key: dialog.key,
              close: () => {
                // The dialog may have been closed, and another opened, while something it started was under way.
                if (opened !== dialog) return
                Dialog.Close()
                clear(dialog)
              },
            }),
          ),
        )
      },
      onDismiss: () => {
        if (opened?.size === id) clear(opened)
      },
    })
  }
  // The GitHub panel in a dialog, for Home and other places with no session and so no side panel.
  app().AddDialog({
    id: "browser",
    title: "GitHub",
    size: "x-large",
    render: (view) => panel(view, { placement: "dialog", width: 880 }),
    onDismiss: () => leave("github:dialog"),
  })
}

/** What a dialog is doing, and why it failed, with a way to run something that says both. */
export function useProgress(view: DialogView, initial?: string) {
  const [busy, setBusy] = local<string | undefined>(`${view.key}busy`, initial)
  const [error, setError] = local<string | undefined>(`${view.key}error`, undefined)
  return { busy, setBusy, error, setError }
}

export const choice = <T>(view: DialogView, name: string, initial: T | (() => T)): [() => T, Setter<T>] => local(`${view.key}${name}`, initial)

/** A dialog's content: its name and what it is about, its fields, and its buttons under a line. */
export function frame(props: { title: string; description?: string; children: Child[]; footer?: Child[]; fill?: boolean }): UiNode {
  return ui.col({ w: "full", ...(props.fill ? { h: "full" as const, minH: 0 } : {}) }, [
    ui.dialogHeader({ title: props.title, ...(props.description ? { description: props.description, wrapTitle: true } : {}) }),
    ui.col({ px: 16, pt: 4, pb: 16, gap: 14, w: "full", ...(props.fill ? { grow: 1, minH: 0 } : {}) }, props.children),
    props.footer &&
      ui.frame(
        { direction: "row", gap: 8, px: 16, py: 12, align: "center", justify: "end", borderSides: [1, 0, 0, 0], border: "border-weak", w: "full", shrink: false },
        props.footer,
      ),
  ])
}

/** A name over what it names, with a line of help. */
export function labelled(label: string, control: Child, hint?: string): UiNode {
  return ui.col({ gap: 6, w: "full" }, [
    text(label, { weight: "medium", size: 12 }),
    // A field grows along a row, so it takes the dialog's width in one.
    ui.row({ w: "full" }, [control]),
    hint && muted(hint, { wrap: true }),
  ])
}

export function select<Value extends string>(
  key: string,
  label: string,
  value: Value,
  options: ReadonlyArray<{ value: Value; label: string }>,
  onChange: (value: Value) => void,
  disabled = false,
): UiNode {
  return ui.select({
    key,
    label,
    value,
    disabled,
    options: options.map((option) => ({ value: option.value, label: option.label })),
    onChange: (event) => {
      const picked = options.find((option) => option.value === event.value)
      if (picked) onChange(picked.value)
    },
  })
}

/** A switch as a row of its own: its name and what it does on the left, the switch on the right. */
export function toggle(key: string, label: string, checked: boolean, onChange: (checked: boolean) => void, description?: string): UiNode {
  return ui.row({ gap: 12, align: "center", w: "full" }, [
    ui.col({ key: `${key}:text`, grow: 1, minW: 0, shrink: true, onPress: () => onChange(!checked) }, [
      text(label, { weight: "medium", size: 12, wrap: true }),
      description && muted(description, { wrap: true }),
    ]),
    ui.switch({ key, label, checked, onChange: (event) => onChange(event.checked ?? !checked) }),
  ])
}

/** What a dialog is doing, or why it failed. */
export function status(progress: { busy: () => string | undefined; error: () => string | undefined }): Child[] {
  const busy = progress.busy()
  const error = progress.error()
  return [
    !!busy && ui.row({ gap: 8, align: "center", role: "status" }, [ui.loader({ size: 14 }), muted(busy, { wrap: true })]),
    !!error && ui.row({ role: "alert", w: "full" }, [muted(error, { wrap: true, selectable: true, color: "status-danger" })]),
  ]
}
