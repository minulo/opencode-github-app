import { render } from "solid-js/web"
import { afterEach, describe, expect, test, vi } from "vitest"
import { inStep } from "../src/gui/in-step"
import { Name } from "../src/gui/name"

let dispose: (() => void) | undefined

afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
})

/** Where something starts and how wide it is. jsdom lays nothing out, so the sizes are set. */
const place = (element: Element, left: number, width: number) => {
  element.getBoundingClientRect = () => ({ left, width, right: left + width }) as DOMRect
}

/** A row with a title `text` pixels long in `room` pixels, whose buttons start `buttons` pixels from the title's start. */
function row(options: { text: number; room: number; buttons: number; folder?: boolean }) {
  const container = document.createElement("div")
  document.body.append(container)
  dispose = render(
    () => (
      <div class={options.folder ? "gha-folder-header" : "gha-row"}>
        <Name>Retry the upload</Name>
        <div class={options.folder ? "gha-folder-actions" : "gha-row-actions"} />
      </div>
    ),
    container,
  )
  const name = container.querySelector<HTMLElement>(".gha-name")!
  const element = name.parentElement!
  place(name, 0, options.room)
  place(name.firstElementChild!, 0, options.text)
  place(name.nextElementSibling!, options.buttons, 28)
  const read = () => ["--gha-under", "--gha-slide", "--gha-slide-time"].map((part) => name.style.getPropertyValue(part))
  return { name, element, read }
}

describe("a row's title", () => {
  test("slides far enough to show its end clear of the row's buttons and the fade, at one speed", () => {
    const { name, element, read } = row({ text: 280, room: 208, buttons: 180 })

    element.dispatchEvent(new Event("pointerenter"))

    expect(read()).toEqual(["28px", "-132px", "2.20s"])
    expect(name.classList.contains("gha-name-slides")).toBe(true)
  })

  test("slides for the keyboard too, and in a repository's header", () => {
    const { element, read } = row({ text: 280, room: 208, buttons: 180, folder: true })

    element.dispatchEvent(new Event("focusin"))

    expect(read()[1]).toBe("-132px")
  })

  test("stays put, with no fade, when it ends before the buttons", () => {
    const { name, element, read } = row({ text: 170, room: 208, buttons: 180 })

    element.dispatchEvent(new Event("pointerenter"))

    expect(read()).toEqual(["28px", "0px", "0.00s"])
    expect(name.classList.contains("gha-name-slides")).toBe(false)
  })

  test("has no buttons to clear in a row whose buttons lie over its time or its line counts", () => {
    const { element, read } = row({ text: 300, room: 296, buttons: 300 })

    element.dispatchEvent(new Event("pointerenter"))

    expect(read().slice(0, 2)).toEqual(["0px", "-36px"])
  })

  test("has a fade at rest only when it is longer than its row", () => {
    const long: boolean[] = []
    for (const text of [208, 230]) {
      let resized = () => {}
      vi.stubGlobal("ResizeObserver", class { constructor(run: () => void) { resized = run } observe() {} disconnect() {} })
      const { name } = row({ text, room: 208, buttons: 180 })
      resized()
      long.push(name.classList.contains("gha-name-long"))
      dispose?.()
      dispose = undefined
    }
    vi.unstubAllGlobals()
    expect(long).toEqual([false, true])
  })
})

test("marks that never stop keep in step, and one that ends keeps its own time", () => {
  const animation = (iterations: number) => ({ startTime: 480, effect: { getTiming: () => ({ iterations }) } })
  const loop = animation(Infinity)
  const once = animation(1)
  const mark = document.createElement("span")
  mark.getAnimations = () => [loop, once] as unknown as Animation[]

  inStep({ target: mark } as unknown as AnimationEvent)

  expect(loop.startTime).toBe(0)
  expect(once.startTime).toBe(480)
})
