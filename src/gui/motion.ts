import { beatAt, unwind } from "./clock"
import { drawnPlace, reduced, services, touch, visits } from "./kit"
import { remember, remembered } from "./remember"

/**
 * What moves in the panel by itself: names that slide while they are pointed at, and lists that give a little past
 * their ends. OpenCode draws no such motion of its own, so it is worked out here for every frame, and only the part of
 * the panel that moves is drawn again. Nothing runs while nothing moves.
 */

/** Moves something on by the time that passed, in milliseconds, and says how long until its next step: 0 for a frame. */
type Step = (elapsed: number) => number

export const DONE = Infinity
const steps = new Map<string, Step>()
let running = false
let waiting: TaskHandle | undefined

/** Forgets every motion, for when OpenCode sets the panel up again. */
export function still() {
  steps.clear()
  names.clear()
  pass = undefined
  unwind()
  fades.clear()
  arrivals.clear()
  partOf.clear()
  lists.clear()
  running = false
  waiting = undefined
  pointed = undefined
  resting = undefined
  pressed = undefined
  free.clear()
}

/** Whether something under this name moves by the frame now. */
export const moving = (key: string) => steps.has(key)

export function move(key: string, step: Step) {
  steps.set(key, step)
  if (waiting) task.cancel(waiting)
  waiting = undefined
  if (!running) void run()
}

async function run() {
  running = true
  let last = Date.now()
  while (steps.size) {
    const now = Date.now()
    // A frame that comes late moves things on by a few frames at most, so nothing jumps.
    const elapsed = Math.min(Math.max(now - last, 1), 64)
    last = now
    let next = DONE
    for (const [key, step] of [...steps]) {
      const wait = step(elapsed)
      if (wait === DONE) {
        if (steps.get(key) === step) steps.delete(key)
      } else next = Math.min(next, wait)
    }
    if (next === DONE) continue
    if (next > 0) {
      waiting = task.delay(next / 1000, () => {
        waiting = undefined
        void run()
      })
      break
    }
    await task.wait()
  }
  running = false
}

// What is pointed at.

let pointed: { key: string; at: number } | undefined
let resting: string | undefined
/** The row pressed last: whoever pressed it has seen it, so it shows no card until another row was pointed at. */
let pressed: string | undefined
/** How long the pointer rests on a row before its name slides and its card shows, in milliseconds: both at once. */
const REST = 400

/** Hears the pointer come over a row and leave it. */
export function point(key: string, entered: boolean) {
  if (entered) {
    const at = Date.now()
    pointed = { key, at }
    if (pressed !== key) pressed = undefined
    touch(partOf.get(key))
    task.delay(REST / 1000, () => {
      if (pointed?.key !== key || pointed.at !== at || pressed === key) return
      resting = key
      touch(partOf.get(key))
    })
    return
  }
  if (pointed?.key !== key) return
  pointed = undefined
  resting = undefined
  touch(partOf.get(key))
}

/** The pointer is on one of the row's own buttons, or back from it: a button has a tooltip of its own, so no card then. */
export function pointAside(key: string, entered: boolean) {
  if (pointed?.key !== key) return
  putAway()
  if (entered) pointed.at = 0
  else point(key, true)
}

const partOf = new Map<string, string>()

/** Whether a row is pointed at, and whether the pointer has rested on it long enough for its card. */
export function pointing(key: string) {
  const part = drawnPlace()
  if (part) partOf.set(key, part)
  return { over: pointed?.key === key, rested: resting === key }
}

/** A row was pressed: its card goes away. */
export function press(key: string) {
  pressed = key
  putAway()
}

/** Puts a row's card away, as when its list scrolls. */
export function putAway() {
  if (!resting) return
  const key = resting
  resting = undefined
  touch(partOf.get(key))
}

// Changes that ease.

/** How long something takes to come or go under the pointer, in milliseconds. */
const FADE_MS = 150
type Fade = { value: number; on: boolean; part?: string; drawn: number; asked: number }
const fades = new Map<string, Fade>()

/** How far something has come, from 0 to 1, that comes while `on` and goes otherwise. */
export function fade(key: string, on: boolean): number {
  const now = Date.now()
  const known = fades.get(key)
  if (!known || reduced()) {
    // What is only now on the screen is there at once.
    fades.set(key, { value: on ? 1 : 0, on, part: drawnPlace(), drawn: now, asked: 0 })
    return on ? 1 : 0
  }
  known.part = drawnPlace()
  known.drawn = now
  if (known.on !== on) {
    known.on = on
    move(`fade:${key}`, (elapsed) => {
      const at = Date.now()
      if (known.asked > known.drawn && at - known.asked > 500) known.value = on ? 1 : 0
      const end = known.on ? 1 : 0
      if (known.value === end) return DONE
      const by = elapsed / FADE_MS
      known.value = known.on ? Math.min(1, known.value + by) : Math.max(0, known.value - by)
      if (known.asked <= known.drawn) known.asked = at
      touch(known.part)
      return known.value === end ? DONE : 0
    })
  }
  // Fast at first and slow at the end, as an eased change is.
  return 1 - (1 - known.value) ** 2
}

/** How long a page takes to come, in milliseconds. */
const ARRIVE_MS = 200
const FIRST = 0.05
const arrivals = new Map<string, { shown: string; visit: number; value: number }>()

/**
 * How far what is `shown` in a place has come, from 0 to 1: a page you go to fades in where it stands. One that
 * another session brings along, or that was there, is there at once.
 */
export function arrival(place: string, shown: string): number {
  const id = `${drawnPlace()}|${place}`
  const known = arrivals.get(id)
  const visit = visits()
  if (known?.shown === shown && known.visit === visit) return 1 - (1 - known.value) ** 2
  const comes = !!known && known.visit === visit && !reduced()
  // It is there from its first frame on, if only just.
  const now = { shown, visit, value: comes ? FIRST : 1 }
  arrivals.set(id, now)
  if (comes) {
    const part = drawnPlace()
    move(`arrival:${id}`, (elapsed) => {
      now.value = Math.min(1, now.value + elapsed / ARRIVE_MS)
      touch(part)
      return now.value < 1 && arrivals.get(id) === now ? 0 : DONE
    })
  }
  return now.value
}

// Names that slide.

/** How fast a long name slides, in points a second: the same for every name, so all of them can be read. */
const SPEED = 60
/** The names of what is selected slide by themselves, and rest this long at their start and their end. */
const PASS_REST = 3000
/** How quickly a name goes back once it is let go of: the time constant, in milliseconds. */
const BACK_MS = 45

type Name = {
  /** Tells one showing of a name from the next: the app says how wide something is only once for each key. */
  id: number
  part?: string
  x: number
  /** How far the name reaches past its room. */
  past: number
  over: boolean
  selected: boolean
  /** It takes part in the pass under way. One that comes during a pass waits for the next. */
  joined: boolean
  /** When it follows the pointer that rests on it. */
  after: number
  drawn: number
  asked: number
}
const names = new Map<string, Name>()
let showings = 0

/**
 * The names of what is selected slide as one: they set out together, rest at their ends until the longest has arrived
 * and has been read, and go back together. `at` is when the rest under way ends.
 */
type Pass = { way: "start" | "out" | "end" | "back"; at: number }
let pass: Pass | undefined

/**
 * How far a name has slid, for the drawing under way. `measured` takes how far it reaches past its room, which only
 * the app knows, and only once it has laid the name out.
 */
export function slide(key: string, over: boolean, selected: boolean) {
  const now = Date.now()
  let name = names.get(key)
  if (reduced() || (!name && !over && !selected)) {
    names.delete(key)
    return { id: 0, x: 0, live: false, measured: () => undefined }
  }
  if (!name) names.set(key, (name = { id: ++showings, x: 0, past: 0, over: false, selected: false, joined: false, after: 0, drawn: now, asked: 0 }))
  const known = name
  known.part = drawnPlace()
  known.drawn = now
  if (over && !known.over) known.after = now + REST
  const altered = known.over !== over || known.selected !== selected
  known.over = over
  known.selected = selected
  if (altered || !steps.has("names")) move("names", slideAll)
  return {
    id: known.id,
    x: known.x,
    live: over || selected || known.x > 0,
    measured: (past: number) => {
      if (Math.abs(past - known.past) < 0.5) return
      known.past = past
      if (known.x > past) {
        known.x = past
        touch(known.part)
      }
      move("names", slideAll)
    },
  }
}

/** Moves every name on, and says how long until one has to move again. */
function slideAll(elapsed: number): number {
  const now = Date.now()
  for (const [key, name] of names) {
    // A name that was moved and not drawn since is no longer on the screen. Drawing it again sets it going again.
    const gone = name.asked > name.drawn && now - name.asked > 500
    if (gone || (!name.over && !name.selected && name.x === 0)) names.delete(key)
  }
  const long = [...names.values()].filter((name) => name.past >= 0.5 || name.x > 0)
  const pointed = long.filter((name) => name.over && now >= name.after)
  const own = long.filter((name) => name.selected)
  let next = passOn(own, pointed, now)
  const by = (SPEED * elapsed) / 1000
  for (const name of long) {
    const before = name.x
    if (name.over && now < name.after && !name.joined) next = Math.min(next, name.after - now)
    else if (pointed.includes(name) || (name.selected && name.joined && pass && (pass.way === "out" || pass.way === "end"))) name.x = Math.min(name.past, name.x + by)
    else if (name.selected) name.x = Math.max(0, name.x - by)
    else name.x = name.x < 0.5 ? 0 : name.x * Math.exp(-elapsed / BACK_MS)
    if (name.x === before) continue
    next = 0
    if (name.asked <= name.drawn) name.asked = now
    touch(name.part)
  }
  return next
}

/** Takes the pass on: from a rest once it is over, and into one once all names have come to it. */
function passOn(own: readonly Name[], pointed: readonly Name[], now: number): number {
  if (!own.length) {
    pass = undefined
    return DONE
  }
  // They set out as a beat begins, like everything else that repeats.
  pass ??= { way: "start", at: beatAt(now + PASS_REST) }
  // One that is pointed at takes the others along when they are at rest, so that they still go as one.
  const led = pass.way === "start" && pointed.some((name) => name.x < name.past)
  if (pass.way === "start" && (led || now >= pass.at)) {
    pass = { way: "out", at: 0 }
    for (const name of own) name.joined = true
  } else if (pass.way === "out" && own.every((name) => !name.joined || name.x >= name.past)) pass = { way: "end", at: now + PASS_REST }
  else if (pass.way === "end" && now >= pass.at) pass = { way: "back", at: 0 }
  else if (pass.way === "back" && own.every((name) => name.x === 0 || name.over)) {
    pass = { way: "start", at: beatAt(now + PASS_REST) }
    for (const name of own) name.joined = false
  }
  return pass.at ? Math.max(1, pass.at - now) : 0
}

// Lists that give.

/** How far the rows can move past an end, in points: approached, never reached. */
const LIMIT = 72
/** How much of the wheel's distance past the end the rows follow when they are at rest. */
const GIVE = 0.5
/** How quickly the rows go back once nothing holds them out: the spring's time constant, in milliseconds. */
const RETURN_MS = 110
/** While the wheel keeps pulling, the spring is this much softer, so a steady pull holds the rows out. */
const HOLD_RETURN_MS = 340
/** A pull holds the rows out for this long after its last turn of the wheel. */
const HOLD_MS = 70
/** Turns of the wheel smaller than this, such as the end of a trackpad's glide, don't hold the rows out. */
const HOLD_DELTA = 3
/**
 * The rows ease toward where the pull puts them in two steps of about this long, so a mouse wheel's notch doesn't jump
 * and turns that come far apart don't make them tremble.
 */
const FOLLOW_MS = 42
/** What is left of a list's speed as it reaches an end dies out over about this long. */
const GLIDE_MS = 90
/** How long a list at its end leaves the wheel to the app after it was turned the other way. */
const HAND_BACK = 0.3
/** How long a mouse wheel with notches can stretch a list after it reached an end. */
const NOTCHED = 0.6
const WHEEL = "gha.wheel"

type List = {
  y: number
  /** How far it can scroll. Unknown until the app has laid it out. */
  end?: number
  at: number
  /** How fast it scrolls, in points a millisecond. */
  speed: number
  /** Where the pull puts the rows: below their place when positive, above it when negative. */
  target: number
  /** On its way to `target`. */
  lag: number
  /** Where the rows are drawn, easing toward `lag`. */
  shown: number
  heldAt: number
  glide: number
  /** The wheel is the app's, because it was turned away from the end. */
  given: boolean
  /** When it last came to an end. */
  arrived: number
  turn: number
}
const lists = new Map<string, List>()
/** Fields the pointer is over that scroll by themselves: the wheel is theirs. */
const free = new Set<string>()

/** Hears the pointer come over something that scrolls by itself inside a list, and leave it. */
export function scrollsAlone(key: string, entered: boolean) {
  if (entered) free.add(key)
  else if (!free.delete(key)) return
  for (const id of lists.keys()) touch(id)
}

/** Whether the wheel has notches, as a mouse's has, and not a trackpad's smooth distance. A Mac's is taken for smooth. */
const notched = () => (remembered(WHEEL) ?? (services().App.Platform === "macos" ? "smooth" : "notched")) === "notched"

/**
 * How a scrolling part stretches past its ends, in the drawing under way. The app takes the wheel for its own
 * scrolling and says nothing of what is left over at an end. So `wheel` is there only while the part rests at an end,
 * to take the turns that go past it, and goes as soon as the wheel is turned back.
 */
export function stretch(id: string) {
  let list = lists.get(id)
  if (!list) lists.set(id, (list = { y: 0, at: 0, speed: 0, target: 0, lag: 0, shown: 0, heldAt: 0, glide: 0, given: false, arrived: 0, turn: 0 }))
  const known = list
  const top = known.y <= 0.5
  const bottom = known.end !== undefined && known.y >= known.end - 0.5
  const fixed = known.end !== undefined && known.end < 1
  const listens = !reduced() && known.end !== undefined && (top || bottom) && !known.given && !free.size && (fixed || !notched() || Date.now() - known.arrived < NOTCHED * 1000)
  return {
    offset: Math.round(known.shown * 10) / 10,
    above: known.y,
    below: known.end === undefined ? 0 : Math.max(0, known.end - known.y),
    scrolled: (y: number, end: number | undefined) => follow(id, known, y, end),
    ...(listens ? { wheel: (event: UiEvent) => pull(id, known, event) } : {}),
  }
}

/** The app scrolled the part. One that comes to an end with some speed goes a little past it. */
function follow(id: string, list: List, y: number, end = list.end) {
  const now = Date.now()
  const elapsed = now - list.at
  const was = { y: list.y, end: list.end }
  const speed = elapsed > 0 && elapsed < 160 ? (y - list.y) / elapsed : 0
  list.at = now
  list.y = y
  if (end !== undefined) list.end = end
  putAway()
  const last = list.end ?? Infinity
  const arrives = was.end !== undefined && was.end === list.end && last >= 1 && ((y <= 0.5 && was.y > 0.5) || (y >= last - 0.5 && was.y < last - 0.5))
  // The turn that reaches the end is cut short by it, and says less of the speed than the one before.
  list.speed = elapsed >= 160 ? 0 : arrives && Math.abs(list.speed) > Math.abs(speed) ? list.speed : list.speed * 0.4 + speed * 0.6
  if (arrives) {
    list.given = false
    list.arrived = now
    if (!reduced()) {
      list.glide = list.speed
      move(`list:${id}`, (step) => spring(id, list, step))
      if (notched()) task.delay(NOTCHED + 0.05, () => touch(id))
    }
    touch(id)
  } else if (was.end !== list.end || Math.min(was.y, y) < EDGE || Math.min(last - was.y, last - y) < EDGE) touch(id)
}

/** How close to an end the fade at that edge of a list starts to go. */
export const EDGE = 24

function pull(id: string, list: List, event: UiEvent) {
  const dy = event.dy ?? 0
  const kind = event.precise === false ? "notched" : "smooth"
  if (dy !== 0 && remembered(WHEEL) !== kind) remember(WHEEL, kind)
  const fixed = (list.end ?? 0) < 1
  // Upwards, to what is above, the wheel's distance is positive.
  const direction = Math.sign(dy)
  const past = Math.abs(dy)
  const sideways = past < Math.abs(event.dx ?? 0)
  // It can scroll the way the wheel turns: the wheel is the app's again.
  const back = !fixed && (direction > 0 ? list.y > 0.5 : list.y < (list.end ?? 0) - 0.5)
  if (sideways || event.ctrl || (back && past > 0)) {
    list.given = true
    list.glide = 0
    const turn = ++list.turn
    touch(id)
    task.delay(HAND_BACK, () => {
      if (list.turn !== turn) return
      list.given = false
      touch(id)
    })
    return
  }
  if (!past) return
  list.glide = 0
  list.arrived = Date.now()
  tug(list, direction * past)
  if (past >= HOLD_DELTA) list.heldAt = Date.now()
  move(`list:${id}`, (step) => spring(id, list, step))
}

/** Pulls the rows by this much of the wheel: down when positive. The further out they are, the less they follow. */
function tug(list: List, distance: number) {
  const direction = Math.sign(distance)
  // A turn the other way only lets the spring work.
  if (list.target * direction < 0) return
  const resistance = (1 - Math.min(Math.abs(list.target) / LIMIT, 1)) ** 2
  list.target = direction * Math.min(Math.abs(list.target) + Math.abs(distance) * GIVE * resistance, LIMIT - 0.5)
}

function spring(id: string, list: List, elapsed: number): number {
  if (list.glide) {
    tug(list, -list.glide * elapsed)
    list.glide *= Math.exp(-elapsed / GLIDE_MS)
    if (Math.abs(list.glide) < 0.02) list.glide = 0
  }
  list.target *= Math.exp(-elapsed / (Date.now() - list.heldAt < HOLD_MS ? HOLD_RETURN_MS : RETURN_MS))
  const follow = 1 - Math.exp(-elapsed / FOLLOW_MS)
  list.lag += (list.target - list.lag) * follow
  list.shown += (list.lag - list.shown) * follow
  touch(id)
  if (Math.abs(list.target) < 0.25 && Math.abs(list.shown) < 0.25 && !list.glide) {
    list.target = list.lag = list.shown = 0
    return DONE
  }
  return 0
}
