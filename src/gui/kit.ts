/**
 * The panel's own small reactive layer. OpenCode draws the panel by calling a function that returns `ui.*` nodes, and
 * calls it again when a signal it read has fired. Everything the panel knows sits in values made here, and every
 * change to one fires the one signal that all of the panel's views read.
 */

let host: WindowContext | undefined
let tick: ScriptSignal | undefined
/** Fires for what only moves: the panel is drawn again, but not the parts of it that stay as they are. */
let beat: ScriptSignal | undefined

/** Takes the context OpenCode hands the panel. Called once, before anything else runs. */
export function start(ctx: WindowContext) {
  host = ctx
  tick = ctx.CreateSignal()
  beat = ctx.CreateSignal()
  parts.clear()
  beats.clear()
  locals.clear()
  loads.clear()
  surfaces.clear()
  places.clear()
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
  for (const key of [...parts.keys()]) if (key.includes(`|${prefix}`)) parts.delete(key)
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

/** What `load` or `warm` has read under this name, if it has. */
export const peek = <T>(key: string) => loads.get(key)?.latest as T | undefined

/** How long the pointer rests on something before what it opens is read, in seconds: passing over a list reads nothing. */
const REST = 0.2
let pointed: string | undefined

/**
 * Reads what a page will show while the pointer rests on the row that opens it, so the page is there at once. The page
 * still reads it again when it opens. `load` finds it under the same key.
 */
export function warm(key: string, entered: boolean, read: () => Promise<unknown>) {
  if (!entered) {
    if (pointed === key) pointed = undefined
    return
  }
  pointed = key
  task.delay(REST, () => {
    if (pointed !== key || loads.has(key)) return
    const entry: Loaded<unknown> = { loading: false }
    loads.set(key, entry)
    read().then(
      (value) => {
        // The page may have opened and read it by now.
        if (entry.latest === undefined) entry.latest = value
        changed()
      },
      // The page says so itself when it can't read it either.
      () => undefined,
    )
  })
}

/** What is on screen in each place the panel draws in, so a view can tell when it comes on screen. */
const surfaces = new Map<string, { shown: Set<string>; visit: number }>()
type Drawing = {
  id: string
  before: ReadonlySet<string>
  now: Set<string>
  view: View
  /** Changes with everything but motion that this place is drawn from. */
  at: string
  arriving: boolean
  part?: string
}
let drawing: Drawing | undefined

/** Counts the times another session came on screen. */
let visit = 0
let routed: string | undefined
function currentVisit() {
  const session = services().Sessions.Routed()?.id
  if (session !== routed) visit++
  routed = session
  return visit
}

/** Tells one session's time on screen from the next. */
export const visits = () => currentVisit()

/** Another session is on screen: OpenCode makes every view anew for it, so all of them are drawn again. */
export function sessionChanged() {
  currentVisit()
  changed()
}

/** Whether what is being drawn is on a dark theme. */
export const onDark = () => drawing?.view.dark ?? true
/** Whether whoever looks at what is being drawn has asked for less motion. */
export const reduced = () => !!drawing?.view.reducedMotion

/**
 * Draws one place, such as a panel tab, a dialog or a settings page, when something it is drawn from has changed: the
 * panel's own values, or one of those in `from`. `mounted`, `onDark` and `part` work inside it.
 */
export function surface<T extends UiNode>(view: View, id: string, from: ReadonlyArray<string | number | boolean | undefined>, draw: () => T | null | undefined): UiNode | null {
  const at = [version(), view.dark, view.reducedMotion, ...from].join("|")
  // Reading the signal has OpenCode ask for this place again whenever anything moves, and the count says whether it was here.
  beat?.Version()
  return view.Memo(id, `${at}|${beats.get(id) ?? 0}`, () => {
    const outer = drawing
    const last = surfaces.get(id)
    const seen = currentVisit()
    drawing = { id, before: last?.shown ?? new Set(), now: new Set(), view, at, arriving: !!last && last.visit !== seen }
    try {
      const node = draw()
      surfaces.set(id, { shown: drawing.now, visit: seen })
      return node
    } finally {
      drawing = outer
    }
  })
}

const parts = new Map<string, { beat: number; shown: string[] }>()

/**
 * Draws a part of a place that is drawn again only when something it shows has changed, or something in it moves. So a
 * name that slides in a list doesn't draw the page beside the list, sixty times a second.
 */
export function part(key: string, draw: () => UiNode): UiNode | null {
  const place = drawing
  if (!place) return draw()
  const id = `${place.id}|${key}`
  const known = parts.get(id) ?? { beat: 0, shown: [] }
  parts.set(id, known)
  const node = place.view.Memo(`part:${key}`, `${place.at}|${known.beat}`, () => {
    const [outer, now] = [place.part, place.now]
    place.part = id
    place.now = new Set()
    try {
      return draw()
    } finally {
      known.shown = [...place.now]
      place.part = outer
      place.now = now
    }
  })
  // What was not drawn again is still on screen.
  for (const name of known.shown) place.now.add(name)
  return node
}

/** The part under way, for `touch` to draw again. */
export const drawnPart = () => drawing?.part
/** The part under way or, outside any, the place. */
export const drawnPlace = () => drawing?.part ?? drawing?.id

/** How often something has moved in each place. */
const beats = new Map<string, number>()

/** Something has moved in this part, or in the place that this name starts with: `place|name`. */
export function touch(id: string | undefined) {
  if (id === undefined) return
  const [place] = id.split("|")
  beats.set(place, (beats.get(place) ?? 0) + 1)
  const known = parts.get(id)
  if (known) known.beat++
  beat?.Fire()
}

/**
 * Whether what is called `name` was not on screen at the last drawing of the place it is in, or was made anew since, as
 * everything is when another session comes on screen.
 */
export function appears(name: string) {
  if (!drawing) return true
  const known = drawing.now.has(name) || (drawing.before.has(name) && !drawing.arriving)
  drawing.now.add(name)
  return !known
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

const places = new Map<string, { y: number; returning: boolean }>()

/** How long a scrolling part is held where it was, in seconds: long enough to be drawn there once. */
const HOLD = 0.15

/**
 * Where a scrolling part is. OpenCode makes the panel anew for each session, which puts every scrolling part back at
 * its top. While `returning` is true the part has just been made anew and belongs at `y`. A page has a place in each
 * session, as each session has its own page; a part that is the `same` in every session has one place in all of them.
 */
export function scrolled(key: string, same = false) {
  const id = [drawing?.id, same ? "" : routed, key].join("|")
  const known = places.get(id) ?? { y: 0, returning: false }
  places.set(id, known)
  if (drawing) {
    const name = `scroll:${key}`
    const before = drawing.before.has(name)
    drawing.now.add(name)
    if (drawing.arriving && known.y > 0) {
      known.returning = true
      task.delay(HOLD, () => {
        known.returning = false
        changed()
      })
    } else if (!drawing.arriving && !before) known.y = 0
  }
  return {
    id,
    y: known.y,
    returning: known.returning,
    moved: (y: number) => {
      if (!known.returning) known.y = y
    },
  }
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
