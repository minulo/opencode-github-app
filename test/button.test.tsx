import { readdirSync, readFileSync } from "node:fs"
import { createSignal } from "solid-js"
import { render } from "solid-js/web"
import { afterEach, describe, expect, test, vi } from "vitest"
import { Button } from "../src/gui/button"
import { host } from "./host"

const holder = vi.hoisted(() => ({ ctx: undefined as unknown }))
vi.mock("@opencode/plugin/gui", async (original) => ({ ...(await original<object>()), usePlugin: () => holder.ctx }))

let dispose: (() => void) | undefined

afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
})

describe("a button", () => {
  test("can't be pressed again while what it started is running", () => {
    holder.ctx = host({}).ctx
    const [busy, setBusy] = createSignal(false)
    const pressed = vi.fn()
    dispose = render(() => <Button busy={busy()} icon="check" onClick={pressed}>Merge</Button>, document.body)
    const button = document.querySelector("button")!

    button.click()
    setBusy(true)
    button.click()

    expect(pressed).toHaveBeenCalledTimes(1)
    expect(button.getAttribute("aria-busy")).toBe("true")
    expect(button.textContent).toContain("Merge")
  })

  test("is the panel's own on every page; only OpenCode's settings page uses the host's", () => {
    const gui = "src/gui"
    const users = readdirSync(gui).filter((name) => name.endsWith(".tsx") && /<(ctx\.)?ui\.Button\b/.test(readFileSync(`${gui}/${name}`, "utf8")))
    expect(users).toEqual(["settings.tsx"])
  })
})
