import { render } from "solid-js/web"
import { afterEach, describe, expect, test } from "vitest"
import { inStep } from "../src/gui/in-step"
import { Name } from "../src/gui/name"

let dispose: (() => void) | undefined

afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
})

/** A row with a title `text` pixels long in `room` pixels, and buttons 28 pixels wide. jsdom lays nothing out, so the sizes are set. */
function row(options: { text: number; room: number; counts?: boolean }) {
  const container = document.createElement("div")
  document.body.append(container)
  dispose = render(
    () => (
      <div class="gha-row">
        <div class="gha-row-main">
          <Name>Retry the upload</Name>
        </div>
        {options.counts ? <span class="gha-diffstat" /> : null}
        <div class="gha-row-actions" />
      </div>
    ),
    container,
  )
  const name = container.querySelector<HTMLElement>(".gha-name")!
  Object.defineProperty(name, "clientWidth", { value: options.room })
  Object.defineProperty(name.firstElementChild!, "offsetWidth", { value: options.text })
  Object.defineProperty(container.querySelector(".gha-row-actions")!, "offsetWidth", { value: 28 })
  const element = container.querySelector<HTMLElement>(".gha-row")!
  const read = () => [name.style.getPropertyValue("--gha-slide"), name.style.getPropertyValue("--gha-slide-time")]
  return { element, read }
}

describe("a row's title", () => {
  test("slides far enough to show its end beside the row's buttons, at one speed", () => {
    const { element, read } = row({ text: 300, room: 208 })

    element.dispatchEvent(new Event("pointerenter"))

    expect(read()).toEqual(["-124px", "2.07s"])
  })

  test("slides for the keyboard too", () => {
    const { element, read } = row({ text: 300, room: 208 })

    element.dispatchEvent(new Event("focusin"))

    expect(read()[0]).toBe("-124px")
  })

  test("stays put when it fits", () => {
    const { element, read } = row({ text: 150, room: 208 })

    element.dispatchEvent(new Event("pointerenter"))

    expect(read()).toEqual(["0px", "0.00s"])
  })

  test("has no buttons to clear in a row whose buttons lie over its line counts", () => {
    const { element, read } = row({ text: 300, room: 296, counts: true })

    element.dispatchEvent(new Event("pointerenter"))

    expect(read()[0]).toBe("-8px")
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
