import { getOwner, onCleanup } from "solid-js"

/** How far a list stretches past its end, in pixels: approached, never reached. */
const LIMIT = 72
/** A pause in the wheel this long lets the list spring back. */
const PAUSE_MS = 110
/** A stretch springs back after this long even while the wheel keeps turning, as a trackpad's glide would hold it out. */
const LONGEST_MS = 280
/** How long the spring back takes. The style's transition is as long. */
const SPRING_MS = 420

/** Wheel events a list inside another has already stretched for, so the outer one keeps still. */
const taken = new WeakSet<Event>()

/**
 * Lets a scrolling list stretch a little past its top or bottom under the wheel or the trackpad, and spring back, as
 * lists do on a phone. The rows move; the list's edges stay put. Nothing moves when the system asks for less motion.
 */
export function bounce(element: HTMLElement) {
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return
  element.classList.add("gha-bounce")
  /** How far the wheel has pulled past the end: negative above the top, positive below the bottom. */
  let stretch = 0
  let startedAt = 0
  let lastAt = -Infinity
  /** A long pull has sprung back: the rest of its gesture is ignored until the wheel pauses. */
  let spent = false
  let letGoTimer: ReturnType<typeof setTimeout> | undefined
  let settleTimer: ReturnType<typeof setTimeout> | undefined

  const show = (pixels: number) => element.style.setProperty("--gha-pull", `${Math.round(pixels * 10) / 10}px`)
  const letGo = () => {
    clearTimeout(letGoTimer)
    if (stretch === 0) return
    stretch = 0
    element.classList.remove("gha-pulling")
    element.classList.add("gha-springing")
    show(0)
    clearTimeout(settleTimer)
    settleTimer = setTimeout(() => element.classList.remove("gha-springing"), SPRING_MS)
  }

  const onWheel = (event: WheelEvent) => {
    if (taken.has(event) || event.ctrlKey) return
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * element.clientHeight : event.deltaY
    if (delta === 0 || Math.abs(delta) < Math.abs(event.deltaX)) return
    const now = Date.now()
    const paused = now - lastAt > PAUSE_MS
    lastAt = now
    if (spent && !paused) return
    spent = false
    const end = element.scrollHeight - element.clientHeight
    const atEnd = end > 1 && (delta < 0 ? element.scrollTop <= 0 : element.scrollTop >= end - 1)
    if (!atEnd || scrollsWithin(event.target, element, delta)) return letGo()
    taken.add(event)
    if (stretch === 0 || Math.sign(stretch) !== Math.sign(delta)) {
      stretch = 0
      startedAt = now
      clearTimeout(settleTimer)
      element.classList.remove("gha-springing")
      element.classList.add("gha-pulling")
    }
    stretch += delta
    show(-rubber(stretch))
    clearTimeout(letGoTimer)
    if (now - startedAt >= LONGEST_MS) {
      spent = true
      return letGo()
    }
    letGoTimer = setTimeout(letGo, PAUSE_MS)
  }

  element.addEventListener("wheel", onWheel, { passive: true })
  if (getOwner())
    onCleanup(() => {
      element.removeEventListener("wheel", onWheel)
      clearTimeout(letGoTimer)
      clearTimeout(settleTimer)
    })
}

/** The rubber band: the further past the end, the less each pixel more moves the rows. */
function rubber(distance: number) {
  const pull = Math.abs(distance) * 0.55
  return (Math.sign(distance) * LIMIT * pull) / (LIMIT + pull)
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
