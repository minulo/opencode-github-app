/**
 * The panel's own small reactive layer. OpenCode draws the panel by calling a function that returns `ui.*` nodes, and
 * calls it again when a signal it read has fired. Everything the panel knows sits in values made here, and every
 * change to one fires the one signal that all of the panel's views read.
 */

let host: WindowContext | undefined
let tick: ScriptSignal | undefined

/** Takes the context OpenCode hands the panel. Called once, before anything else runs. */
export function start(ctx: WindowContext) {
  host = ctx
  tick = ctx.CreateSignal()
  locals.clear()
  loads.clear()
  surfaces.clear()
  editors.clear()
  spare.length = 0
}

export function app(): WindowContext {
  if (!host) throw new Error("The GitHub panel is not ready")
  return host
}

export const services = () => app().services

/** Says that something the panel draws has changed. */
export function changed() {
  tick?.Fire()
}

/** Changes whenever anything the panel knows does: every view reads it, and has it in its memo's version. */
export function version() {
  return tick?.Version() ?? 0
}

export type Setter<T> = (value: T | ((before: T) => T)) => T

/** A value whose change draws the panel again. */
export function signal<T>(): [() => T | undefined, Setter<T | undefined>]
export function signal<T>(initial: T): [() => T, Setter<T>]
export function signal<T>(initial?: T): [() => T | undefined, Setter<T | undefined>] {
  let current = initial
  return [
    () => current,
    (value) => {
      const next = typeof value === "function" ? (value as (before: T | undefined) => T | undefined)(current) : value
      if (next === current) return next
      current = next
      changed()
      return next
    },
  ]
}

/** A set of values by name. */
export function record<T>() {
  let all: Record<string, T | undefined> = {}
  return {
    all: () => all as Readonly<Record<string, T>>,
    get: (key: string) => all[key],
    set: (key: string, value: T | undefined) => {
      if (value === undefined) delete all[key]
      else all[key] = value
      changed()
    },
    replace: (next: Record<string, T>) => {
      all = { ...next }
      changed()
    },
  }
}

const locals = new Map<string, unknown>()

/** A view's own value, such as which tab it shows, kept under a name from one drawing to the next. */
export function local<T>(key: string, initial: T | (() => T)): [() => T, Setter<T>] {
  if (!locals.has(key)) locals.set(key, typeof initial === "function" ? (initial as () => T)() : initial)
  return [
    () => locals.get(key) as T,
    (value) => {
      const before = locals.get(key) as T
      const next = typeof value === "function" ? (value as (before: T) => T)(before) : value
      if (next === before) return next
      locals.set(key, next)
      changed()
      return next
    },
  ]
}

/** Forgets the values, editors and loads of a view that is gone, by the start of their names. */
export function forget(prefix: string) {
  for (const key of [...locals.keys()]) if (key.startsWith(prefix)) locals.delete(key)
  for (const key of [...loads.keys()]) if (key.startsWith(prefix)) loads.delete(key)
  for (const [key, editor] of [...editors]) {
    if (!key.startsWith(prefix)) continue
    editors.delete(key)
    editor.SetText("")
    spare.push(editor)
  }
}

/** Runs something right after the drawing or the handler under way: a view may not change anything while it is drawn. */
export function later(run: () => void) {
  task.defer(run)
}

export type Loaded<T> = {
  /** What was read last. It stays while a newer version is being read. */
  latest?: T
  loading: boolean
  error?: unknown
}

const loads = new Map<string, Loaded<unknown> & { version?: string }>()

/**
 * What a view shows from GitHub: read when the view is first drawn and again when `version` changes. An answer that a
 * newer request has overtaken is dropped. Without a version nothing is read.
 */
export function load<T>(key: string, at: string | undefined, read: () => Promise<T>): Loaded<T> {
  let entry = loads.get(key) as (Loaded<T> & { version?: string }) | undefined
  if (!entry) loads.set(key, (entry = { loading: false }))
  const known = entry
  if (at === undefined || known.version === at) return known
  known.version = at
  known.loading = true
  const settle = (apply: () => void) => {
    if (loads.get(key) !== known || known.version !== at) return
    known.loading = false
    apply()
    changed()
  }
  later(() => {
    read().then(
      (value) =>
        settle(() => {
          known.latest = value
          known.error = undefined
        }),
      (error: unknown) =>
        settle(() => {
          known.error = error
        }),
    )
  })
  return known
}

/** What is on screen in each place the panel draws in, so a view can tell when it comes on screen. */
const surfaces = new Map<string, Set<string>>()
let drawing: { before: ReadonlySet<string>; now: Set<string>; dark: boolean } | undefined

/** Whether what is being drawn is on a dark theme. */
export const onDark = () => drawing?.dark ?? true

/** Draws one place: a panel tab, a dialog, a settings page. `mounted` and `onDark` work inside it. */
export function surface<T>(id: string, dark: boolean, draw: () => T): T {
  const outer = drawing
  drawing = { before: surfaces.get(id) ?? new Set(), now: new Set(), dark }
  try {
    const node = draw()
    surfaces.set(id, drawing.now)
    return node
  } finally {
    drawing = outer
  }
}

/** Runs `run` when the view named `key` comes on screen: it was not in the last drawing of the place it is in. */
export function mounted(key: string, run: () => void) {
  if (!drawing || drawing.now.has(key)) return
  drawing.now.add(key)
  if (!drawing.before.has(key)) later(run)
}

/** A place that is gone, such as a closed dialog: what it showed comes on screen anew the next time. */
export function leave(id: string) {
  surfaces.delete(id)
}

const editors = new Map<string, Editor>()
const spare: Editor[] = []
const heard = new Map<Editor, { changed?: (text: string) => void; pressed?: (key: string) => void }>()

export type EditorHandlers = { changed?: (text: string) => void; pressed?: (key: string) => void }

/**
 * A text field's content, by name. OpenCode owns the field and what is typed in it; the panel hears each change. A
 * field that is no longer needed is used again for the next one, since OpenCode keeps every field ever made.
 */
export function editor(key: string, initial: string | (() => string) = "", handlers: EditorHandlers = {}): Editor {
  let field = editors.get(key)
  if (!field) {
    const text = typeof initial === "function" ? initial() : initial
    field = spare.pop()
    if (!field) {
      const made = app().CreateEditor(text)
      made.Changed.Connect((value) => {
        heard.get(made)?.changed?.(value)
        changed()
      })
      made.KeyPressed.Connect((name) => heard.get(made)?.pressed?.(name))
      field = made
    }
    // OpenCode keeps a field's text when the panel's code is loaded again, whatever that field was for before.
    if (field.Text() !== text) field.SetText(text)
    editors.set(key, field)
  }
  heard.set(field, handlers)
  return field
}

/** The text in a named field, if it exists. */
export function typed(key: string) {
  return editors.get(key)?.Text() ?? ""
}

/** Puts text in a named field, if it exists. */
export function setText(key: string, text: string) {
  const field = editors.get(key)
  if (field && field.Text() !== text) field.SetText(text)
}

/** Empties a named field. */
export const clearText = (key: string) => setText(key, "")

/** Puts the keyboard in a named field, if it exists. The panel has to be drawn again for the field to take it. */
export function focusField(key: string) {
  editors.get(key)?.Focus()
  changed()
}
