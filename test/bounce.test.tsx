import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { bounce } from "../src/gui/bounce"

/** A list 400 pixels tall over `content` pixels of rows, scrolled to `top`. jsdom lays nothing out, so the sizes are set. */
function list(options: { content?: number; top?: number; inside?: HTMLElement } = {}) {
  const element = document.createElement("div")
  element.append(document.createElement("div"))
  ;(options.inside ?? document.body).append(element)
  let top = options.top ?? 0
  Object.defineProperty(element, "clientHeight", { configurable: true, get: () => 400 })
  Object.defineProperty(element, "scrollHeight", { configurable: true, get: () => options.content ?? 1000 })
  Object.defineProperty(element, "scrollTop", { configurable: true, get: () => top, set: (value: number) => (top = value) })
  bounce(element)
  return element
}

const wheel = (target: Element, deltaY: number) => target.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true }))
const offset = (element: HTMLElement) => parseFloat(element.style.getPropertyValue("--gha-pull") || "0")
const bouncing = (element: HTMLElement) => element.classList.contains("gha-bouncing")
/** The rows' offset after each frame for `ms`. */
function watch(element: HTMLElement, ms: number) {
  const seen: number[] = []
  for (let elapsed = 0; elapsed < ms; elapsed += 16) {
    vi.advanceTimersByTime(16)
    seen.push(offset(element))
  }
  return seen
}

beforeEach(() => vi.useFakeTimers())

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe("a list that stretches past its ends", () => {
  test("follows the wheel down past its top, then eases back to rest once the wheel stops", () => {
    const element = list()

    wheel(element, -100)
    const seen = watch(element, 1500)

    expect(element.classList.contains("gha-bounce")).toBe(true)
    expect(Math.max(...seen)).toBeGreaterThan(15)
    expect(seen.at(-1)).toBe(0)
    expect(bouncing(element)).toBe(false)
  })

  test("moves a little every frame, never in jumps, on the way out and back", () => {
    const element = list()

    wheel(element, -100)
    const seen = [0, ...watch(element, 1500)]

    const steps = seen.slice(1).map((value, index) => Math.abs(value - seen[index]!))
    expect(Math.max(...steps)).toBeLessThan(10)
    const peak = seen.indexOf(Math.max(...seen))
    expect(peak).toBeGreaterThan(1)
    expect(seen.slice(peak).every((value, index, after) => index === 0 || value <= after[index - 1]!)).toBe(true)
  })

  test("stretches up past its bottom", () => {
    const element = list({ top: 600 })

    wheel(element, 100)

    expect(Math.min(...watch(element, 200))).toBeLessThan(-15)
  })

  test("never stretches as far as 72 pixels, however hard it is pulled", () => {
    const element = list()
    const seen: number[] = []

    for (let turn = 0; turn < 20; turn++) {
      wheel(element, -100_000)
      seen.push(...watch(element, 16))
    }

    expect(Math.max(...seen)).toBeGreaterThan(50)
    expect(Math.max(...seen)).toBeLessThan(72)
  })

  test("stretches every time, also when there is nothing to scroll", () => {
    const element = list({ content: 300 })

    wheel(element, -100)
    expect(Math.max(...watch(element, 1000))).toBeGreaterThan(15)

    wheel(element, 100)
    expect(Math.min(...watch(element, 1000))).toBeLessThan(-15)
  })

  test("a turn the other way lets the rows come back first, without jumping across", () => {
    const element = list({ content: 300 })

    wheel(element, -100)
    const out = watch(element, 96)
    wheel(element, 100)
    const back = [out.at(-1)!, ...watch(element, 400)]

    const steps = back.slice(1).map((value, index) => Math.abs(value - back[index]!))
    expect(Math.max(...steps)).toBeLessThan(10)
    expect(Math.min(...back)).toBeGreaterThanOrEqual(0)
  })

  test("stretches by the part of a wheel turn that goes past the end", () => {
    const near = list({ top: 30 })
    wheel(near, -90)
    expect(Math.max(...watch(near, 300))).toBeGreaterThan(10)

    const inside = list({ top: 30 })
    wheel(inside, -20)
    expect(Math.max(...watch(inside, 300))).toBe(0)
  })

  test("scrolls as usual away from its ends", () => {
    const element = list({ top: 200 })

    wheel(element, -50)

    expect(Math.max(...watch(element, 300))).toBe(0)
    expect(bouncing(element)).toBe(false)
  })

  test("a steady pull holds the rows out, and they come back as soon as it stops", () => {
    const element = list()
    const held: number[] = []

    for (let elapsed = 0; elapsed < 800; elapsed += 16) {
      wheel(element, -12)
      held.push(...watch(element, 16))
    }

    expect(Math.min(...held.slice(10))).toBeGreaterThan(10)
    expect(watch(element, 1500).at(-1)).toBe(0)
  })

  test("a trackpad's fading glide springs back while its last small turns still come", () => {
    const element = list()
    const seen: number[] = []

    for (let turn = 0; turn < 60; turn++) {
      wheel(element, -60 * 0.9 ** turn)
      seen.push(...watch(element, 16))
    }

    expect(seen.at(-1)!).toBeLessThan(Math.max(...seen) / 4)
  })

  test("leaves the wheel to a scroller inside it that can still scroll that way", () => {
    const element = list()
    const inner = document.createElement("div")
    inner.style.overflowY = "auto"
    Object.defineProperty(inner, "clientHeight", { value: 100 })
    Object.defineProperty(inner, "scrollHeight", { value: 300 })
    Object.defineProperty(inner, "scrollTop", { value: 50, writable: true })
    element.firstElementChild!.append(inner)

    wheel(inner, -40)

    expect(Math.max(...watch(element, 300))).toBe(0)
  })

  test("stretches only the innermost of two lists at their ends", () => {
    const outer = list()
    const inner = list({ inside: outer.firstElementChild as HTMLElement })

    wheel(inner.firstElementChild!, -100)

    expect(Math.max(...watch(inner, 300))).toBeGreaterThan(15)
    expect(Math.max(...watch(outer, 300))).toBe(0)
  })

  test("keeps still when the system asks for less motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }))
    const element = list()

    wheel(element, -100)

    expect(element.classList.contains("gha-bounce")).toBe(false)
    expect(Math.max(...watch(element, 300))).toBe(0)
  })
})
