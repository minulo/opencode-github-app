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
const pulling = (element: HTMLElement) => element.classList.contains("gha-pulling")

beforeEach(() => vi.useFakeTimers())

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe("a list that stretches past its ends", () => {
  test("stretches down past its top while the wheel pulls, then springs back once the wheel pauses", () => {
    const element = list()

    wheel(element, -100)

    expect(element.classList.contains("gha-bounce")).toBe(true)
    expect(pulling(element)).toBe(true)
    expect(offset(element)).toBeCloseTo(31.2, 1)

    vi.advanceTimersByTime(110)

    expect(pulling(element)).toBe(false)
    expect(element.classList.contains("gha-springing")).toBe(true)
    expect(offset(element)).toBe(0)

    vi.advanceTimersByTime(420)

    expect(element.classList.contains("gha-springing")).toBe(false)
  })

  test("stretches up past its bottom", () => {
    const element = list({ top: 600 })

    wheel(element, 100)

    expect(offset(element)).toBeCloseTo(-31.2, 1)
  })

  test("stretches less for each pixel more, and never as far as 72 pixels", () => {
    const element = list()
    const seen: number[] = []

    for (let turn = 0; turn < 12; turn++) {
      wheel(element, -60)
      seen.push(offset(element))
      vi.advanceTimersByTime(16)
    }
    wheel(element, -100_000)

    const steps = seen.slice(1).map((value, index) => value - seen[index]!)
    expect(steps.every((step) => step > 0)).toBe(true)
    expect(steps.every((step, index) => index === 0 || step < steps[index - 1]!)).toBe(true)
    expect(offset(element)).toBeGreaterThan(70)
    expect(offset(element)).toBeLessThan(72)
  })

  test("scrolls as usual away from its ends", () => {
    const element = list({ top: 200 })

    wheel(element, -50)

    expect(pulling(element)).toBe(false)
  })

  test("doesn't stretch when there is nothing to scroll", () => {
    const element = list({ content: 400 })

    wheel(element, -100)

    expect(pulling(element)).toBe(false)
  })

  test("springs back once during a long pull, and the rest of that gesture leaves it be", () => {
    const element = list()

    const seen: boolean[] = []
    for (let elapsed = 0; elapsed <= 600; elapsed += 16) {
      wheel(element, -20)
      seen.push(pulling(element))
      vi.advanceTimersByTime(16)
    }

    const sprung = seen.indexOf(false)
    expect(sprung).toBeGreaterThan(0)
    expect(seen.slice(sprung).every((state) => !state)).toBe(true)
    expect(offset(element)).toBe(0)

    vi.advanceTimersByTime(200)
    wheel(element, -20)

    expect(pulling(element)).toBe(true)
  })

  test("springs back as soon as the wheel turns the other way", () => {
    const element = list()

    wheel(element, -100)
    wheel(element, 40)

    expect(pulling(element)).toBe(false)
    expect(offset(element)).toBe(0)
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

    expect(pulling(element)).toBe(false)
  })

  test("stretches only the innermost of two lists at their ends", () => {
    const outer = list()
    const inner = list({ inside: outer.firstElementChild as HTMLElement })

    wheel(inner.firstElementChild!, -100)

    expect(pulling(inner)).toBe(true)
    expect(pulling(outer)).toBe(false)
  })

  test("keeps still when the system asks for less motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }))
    const element = list()

    wheel(element, -100)

    expect(element.classList.contains("gha-bounce")).toBe(false)
    expect(pulling(element)).toBe(false)
  })
})
