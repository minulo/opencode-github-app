import { createRoot } from "solid-js"
import { afterEach, describe, expect, test } from "vitest"
import { keepPanel } from "../src/gui/follow"
import { host } from "./host"

let dispose: (() => void) | undefined
afterEach(() => dispose?.())

/** The panel-following rule under a stand-in host. */
function mount() {
  const fake = host({})
  createRoot((stop) => {
    dispose = stop
    keepPanel(fake.ctx as never)
  })
  return fake
}

/** Lets the effects that react to a route or layout change run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("the GitHub panel when the session on screen changes", () => {
  test("a panel that is on screen comes along to the next session", async () => {
    const fake = mount()
    fake.route("ses_1")
    fake.ctx.layout.open("github-app:work", { id: "ses_1" })
    await settle()
    fake.shown.length = 0

    fake.route("ses_2")
    await settle()

    expect(fake.shown).toEqual([{ key: "github-app:work", session: "ses_2", options: { tab: "select" } }])
  })

  test("a panel that is not on screen stays away", async () => {
    const fake = mount()
    fake.route("ses_1")
    await settle()

    fake.route("ses_2")
    await settle()

    expect(fake.shown).toEqual([])
  })

  test("it comes along through Home, where no session is on screen", async () => {
    const fake = mount()
    fake.route("ses_1")
    fake.ctx.layout.open("github-app:work", { id: "ses_1" })
    await settle()
    fake.shown.length = 0

    fake.route(undefined)
    await settle()
    fake.route("ses_3")
    await settle()

    expect(fake.shown.map((entry) => entry.session)).toEqual(["ses_3"])
  })

  test("hiding it in a session means it no longer comes along", async () => {
    const fake = mount()
    fake.route("ses_1")
    fake.ctx.layout.open("github-app:work", { id: "ses_1" })
    await settle()
    fake.ctx.layout.hide("github-app:work", { id: "ses_1" })
    await settle()
    fake.shown.length = 0

    fake.route("ses_2")
    await settle()

    expect(fake.shown).toEqual([])
  })

  test("a pull request opened as a tab of its own comes along as that tab", async () => {
    const fake = mount()
    fake.route("ses_1")
    fake.ctx.layout.open("github-app:pr/acme/app/7", { id: "ses_1" })
    await settle()
    fake.shown.length = 0

    fake.route("ses_2")
    await settle()

    expect(fake.shown.map((entry) => entry.key)).toEqual(["github-app:pr/acme/app/7"])
  })

  test("a session that shows another panel's tab keeps it on screen, with GitHub added to its strip", async () => {
    const fake = mount()
    fake.route("ses_2")
    fake.ctx.layout.open("browser:page", { id: "ses_2" })
    fake.route("ses_1")
    fake.ctx.layout.open("github-app:work", { id: "ses_1" })
    await settle()
    fake.shown.length = 0

    fake.route("ses_2")
    await settle()

    expect(fake.shown).toEqual([{ key: "github-app:work", session: "ses_2", options: { tab: "append" } }])
    expect(fake.ctx.layout.state("browser:page", { id: "ses_2" })).toBe("visible")
  })

  test("a session that shows another panel's tab and already has GitHub in its strip is left as it is", async () => {
    const fake = mount()
    fake.route("ses_2")
    fake.ctx.layout.open("github-app:work", { id: "ses_2" })
    fake.ctx.layout.open("browser:page", { id: "ses_2" })
    fake.route("ses_1")
    fake.ctx.layout.open("github-app:work", { id: "ses_1" })
    await settle()
    fake.shown.length = 0

    fake.route("ses_2")
    await settle()

    expect(fake.shown).toEqual([])
    expect(fake.ctx.layout.state("browser:page", { id: "ses_2" })).toBe("visible")
  })

  test("a session that already shows the panel is left as it is", async () => {
    const fake = mount()
    fake.route("ses_2")
    fake.ctx.layout.open("github-app:work", { id: "ses_2" })
    fake.route("ses_1")
    fake.ctx.layout.open("github-app:work", { id: "ses_1" })
    await settle()
    fake.shown.length = 0

    fake.route("ses_2")
    await settle()

    expect(fake.shown).toEqual([])
  })
})
