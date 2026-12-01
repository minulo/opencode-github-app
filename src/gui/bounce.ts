import { getOwner, onCleanup } from "solid-js"

/** How far the rows can move past an end, in pixels: approached, never reached. */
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
/** The rows ease toward where the pull puts them over about this long, so a mouse wheel's notch doesn't jump. */
const FOLLOW_MS = 70

/** Wheel events a list inside another has already stretched for, so the outer one keeps still. */
const taken = new WeakSet<Event>()

/**
 * Lets a scrolling list stretch past its top or bottom under the wheel or the trackpad and spring back, as lists do
 * on a phone, every time, also when it has nothing to scroll. A spring pulls the rows back on every frame and the
 * wheel pulls them out, so a steady pull holds them out, a fading trackpad glide lets them go, and every movement is
 * eased frame by frame. The rows move; the list's edges stay put. Nothing moves when the system asks for less motion.
 */
export function bounce(element: HTMLElement) {
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return
  element.classList.add("gha-bounce")
  /** Where the pull puts the rows: positive below their place (stretched past the top), negative above it. */
  let target = 0
  /** Where the rows are drawn, easing toward `target`. */
  let shown = 0
  let heldAt = -Infinity
  let lastFrame = 0
  let frame: number | undefined

  const draw = (pixels: number) => element.style.setProperty("--gha-pull", `${Math.round(pixels * 10) / 10}px`)
  const step = () => {
    const now = Date.now()
    const elapsed = Math.min(Math.max(now - lastFrame, 1), 64)
    lastFrame = now
    target *= Math.exp(-elapsed / (now - heldAt < HOLD_MS ? HOLD_RETURN_MS : RETURN_MS))
    shown += (target - shown) * (1 - Math.exp(-elapsed / FOLLOW_MS))
    if (Math.abs(target) < 0.25 && Math.abs(shown) < 0.25) {
      target = shown = 0
      frame = undefined
      draw(0)
      element.classList.remove("gha-bouncing")
      return
    }
    draw(shown)
    frame = requestAnimationFrame(step)
  }

  const onWheel = (event: WheelEvent) => {
    if (taken.has(event) || event.ctrlKey) return
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * element.clientHeight : event.deltaY
    if (delta === 0 || Math.abs(delta) < Math.abs(event.deltaX)) return
    if (scrollsWithin(event.target, element, delta)) return
    // The part of this turn the list can't scroll: all of it at an end, some of it just before one.
    const room = delta < 0 ? element.scrollTop : Math.max(0, element.scrollHeight - element.clientHeight - element.scrollTop)
    const past = Math.abs(delta) - (room < 1 ? 0 : room)
    if (past <= 0) return
    taken.add(event)
    const direction = delta < 0 ? 1 : -1
    // A turn the other way only lets the spring work.
    if (target * direction >= 0) {
      const resistance = (1 - Math.min(Math.abs(target) / LIMIT, 1)) ** 2
      target = direction * Math.min(Math.abs(target) + past * GIVE * resistance, LIMIT - 0.5)
      if (past >= HOLD_DELTA) heldAt = Date.now()
    }
    if (frame === undefined) {
      element.classList.add("gha-bouncing")
      lastFrame = Date.now()
      frame = requestAnimationFrame(step)
    }
  }

  element.addEventListener("wheel", onWheel, { passive: true })
  if (getOwner())
    onCleanup(() => {
      element.removeEventListener("wheel", onWheel)
      if (frame !== undefined) cancelAnimationFrame(frame)
    })
}

/** Whether something between where the wheel turned and the list can still scroll that way, and so takes the wheel. */
function scrollsWithin(target: EventTarget | null, list: HTMLElement, delta: number) {
  for (let node = target instanceof Element ? target : null; node && node !== list; node = node.parentElement) {
    if (!(node instanceof HTMLElement) || node.scrollHeight <= node.clientHeight + 1) continue
    const overflow = getComputedStyle(node).overflowY
    if (overflow !== "auto" && overflow !== "scroll") continue
    if (delta < 0 ? node.scrollTop > 0 : node.scrollTop < node.scrollHeight - node.clientHeight - 1) return true
  }
  return false
}
