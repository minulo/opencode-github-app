import ui from "@opencode/ui"
import { appears, drawnPlace, reduced, touch } from "./kit"
import { DONE, move, moving } from "./motion"

/**
 * One clock for all that moves in the panel without end: the marks of what is running or waiting for you, the band of
 * light over "Working", and the names that slide by themselves. They start together, and stay together.
 *
 * OpenCode starts each loop when its element comes on screen, and can't be told to start one part of the way through.
 * So a mark that comes later is drawn frame by frame at the place where the others are, until the beat ends. Then all
 * marks are made anew at once, which can't be seen, as a loop ends where it starts, and OpenCode keeps them going.
 */

/** How long a beat is, in milliseconds. Everything that repeats takes one, and an arc that turns takes half of one. */
export const BEAT = 1800
/** The bigger the lateness at which a beat's end is noticed, the more a new start would show. Past this it waits for the next. */
const LATE = 60

/** When the beat that the loops go by began. */
let began = 0
/** Counts the times all marks were started. */
let round = 0
type Mark = { place?: string; from: number }
const marks = new Map<string, Mark>()

/** Forgets every mark, for when OpenCode sets the panel up again. */
export function unwind() {
  marks.clear()
  began = 0
  round = 0
}

/** When the first beat begins that is not before `time`. */
export const beatAt = (time: number) => began + Math.ceil((time - began) / BEAT) * BEAT

/**
 * How a mark called `name` moves in the drawing under way: `at` is its place in the beat, from 0 to 1, while it is
 * drawn frame by frame, and is absent once OpenCode loops it. Undefined when whoever looks wants less motion.
 */
function turn(name: string): { key: string; at?: number } | undefined {
  const fresh = appears(`mark:${name}`)
  if (reduced()) {
    marks.delete(name)
    return undefined
  }
  let mark = marks.get(name)
  if (!mark || fresh) marks.set(name, (mark = { from: round + 1 }))
  mark.place = drawnPlace()
  const key = `${name}:${round}`
  if (mark.from <= round) return { key }
  if (!moving("marks")) join()
  return { key, at: (((Date.now() - began) % BEAT) + BEAT) % BEAT / BEAT }
}

/** Moves the marks that came last by the frame until the beat ends, and then starts all of them. */
function join() {
  let end = beatAt(Date.now() + 1)
  move("marks", () => {
    const now = Date.now()
    const starts = now >= end && now - end < LATE
    if (starts) {
      began = now
      round++
    } else if (now >= end) end = beatAt(now + 1)
    const places = new Set<string>()
    for (const { place, from } of marks.values()) if (place && (starts || from > round)) places.add(place)
    for (const place of places) touch(place)
    return starts ? DONE : 0
  })
}

/** The app's own easing for its loops, cubic-bezier(0.42, 0, 0.58, 1), so that both ways of drawing a mark agree. */
export function ease(x: number): number {
  if (x <= 0 || x >= 1) return Math.min(1, Math.max(0, x))
  let [low, high] = [0, 1]
  for (let step = 0; step < 20; step++) {
    const t = (low + high) / 2
    const at = 3 * (1 - t) ** 2 * t * 0.42 + 3 * (1 - t) * t ** 2 * 0.58 + t ** 3
    if (at < x) low = t
    else high = t
  }
  const t = (low + high) / 2
  return 3 * (1 - t) * t ** 2 + t ** 3
}

const SECONDS = BEAT / 1000

/** An icon that turns, twice a beat. */
export function spinning(name: string, icon: IconName, props: UiIconProps): UiNode {
  const on = turn(name)
  if (!on) return ui.icon(icon, props)
  return ui.box({ key: on.key, center: true, shrink: false, ...(on.at === undefined ? { loop: `spin:${SECONDS / 2}` } : { rotate: ((on.at * 2) % 1) * 360 }) }, [ui.icon(icon, props)])
}

/** What a box takes to go from `low` to full strength and back, once a beat. */
export function breathing(name: string, low: number): UiBoxProps {
  const on = turn(name)
  if (!on) return {}
  if (on.at === undefined) return { key: on.key, loop: `blink:${SECONDS}:${low}` }
  return { key: on.key, opacity: low + (1 - low) * ease(on.at < 0.5 ? on.at * 2 : (1 - on.at) * 2) }
}

/** How far the band of light goes in a beat, in points: the same over any words, so that it is at the same place in all. */
const TRAVEL = 150
/** The band, as windows within one another: how wide each is, and how strongly the light shows in it. */
const BAND = [
  { w: 54, opacity: 0.35 },
  { w: 36, opacity: 0.5 },
  { w: 18, opacity: 1 },
]
const WIDE = BAND[0].w

/** Words with a band of light that crosses them once a beat. */
export function shimmering(name: string, words: string, color: Color, light: Color): UiNode {
  const on = turn(name)
  const look = { size: 12, lineHeight: 20, noWrap: true }
  const still = ui.text(words, { ...look, color })
  if (!on) return still
  const way = TRAVEL + WIDE
  // A window that slides one way over words that slide the other way as much: the words stay, and the window shows them.
  const slides = (w: number, by: number): UiBoxProps => (on.at === undefined ? { loop: `slide:${SECONDS}:${by / w}:0` } : { offset: { x: by * ease(on.at), y: 0 } })
  return ui.box({ key: name, clip: true, shrink: false, h: 20 }, [
    still,
    ...BAND.map(({ w, opacity }, index) => {
      const left = (WIDE - w) / 2 - WIDE
      return ui.box({ key: `${on.key}:${index}`, pin: { left, top: 0 }, w, h: 20, clip: true, opacity, ...slides(w, way) }, [
        ui.box({ pin: { left: 0, top: 0 }, w, h: 20, ...slides(w, -way) }, [ui.box({ pin: { left: -left, top: 0 } }, [ui.text(words, { ...look, color: light })])]),
      ])
    }),
  ])
}
