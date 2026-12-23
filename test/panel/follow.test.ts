import { afterEach, describe, expect, test } from "vitest"
import { closeAll, settled, start } from "./host"

afterEach(closeAll)

const OURS = "github-app:work"
const BROWSER = "browser:page"

/** The app on ses_1, whose side panel shows what `one` says, and with ses_2 as `two` says. */
async function mount(one: string[], two: string[] = []) {
  const app = await start()
  if (one.length) app.panels.ses_1 = { tabs: [...one], visible: one.at(-1) }
  if (two.length) app.panels.ses_2 = { tabs: [...two], visible: two.at(-1) }
  // The app asks for the button again whenever a panel opens or closes.
  app.button()
  const go = async (session: string | undefined) => {
    app.route(session)
    await settled()
  }
  return { ...app, go }
}

describe("the GitHub panel when the session on screen changes", () => {
  test("a panel that is on screen comes along to the next session", async () => {
    const app = await mount([OURS])
    await app.go("ses_2")
    expect(app.panels.ses_2).toEqual({ tabs: [OURS], visible: OURS })
  })

  test("a panel that is not on screen stays away", async () => {
    const app = await mount([])
    await app.go("ses_2")
    expect(app.panels.ses_2?.tabs ?? []).toEqual([])
  })

  test("it comes along through Home, where no session is on screen", async () => {
    const app = await mount([OURS])
    await app.go(undefined)
    await app.go("ses_3")
    expect(app.panels.ses_3.visible).toBe(OURS)
  })

  test("hiding it in a session means it no longer comes along", async () => {
    const app = await mount([OURS])
    app.pressButton()
    app.button()
    await app.go("ses_2")
    expect(app.panels.ses_2?.tabs ?? []).toEqual([])
  })

  test("a pull request opened as a tab of its own comes along as that tab", async () => {
    const tab = "github-app:pr/acme/app/7"
    const app = await mount([tab])
    await app.go("ses_2")
    expect(app.panels.ses_2.visible).toBe(tab)
  })

  test("a session that shows another panel's tab keeps it on screen, with GitHub added to its strip", async () => {
    const app = await mount([OURS], [BROWSER])
    await app.go("ses_2")
    expect(app.panels.ses_2).toEqual({ tabs: [BROWSER, OURS], visible: BROWSER })
  })

  test("a session that shows another panel's tab and already has GitHub in its strip is left as it is", async () => {
    const app = await mount([OURS], [OURS, BROWSER])
    await app.go("ses_2")
    expect(app.panels.ses_2).toEqual({ tabs: [OURS, BROWSER], visible: BROWSER })
  })
})

describe("the GitHub button at the top of the window", () => {
  test("shows the panel, then hides it, and looks pressed in between", async () => {
    const app = await mount([])
    expect(app.button()!.pressed).toBe(false)
    app.pressButton()
    expect(app.button()!.pressed).toBe(true)
    expect(app.panels.ses_1.visible).toBe(OURS)
    app.pressButton()
    expect(app.button()!.pressed).toBe(false)
  })

  test("always opens the panel in a narrow window, which has no side panel to hide", async () => {
    const app = await start({ narrow: true })
    app.pressButton()
    app.pressButton()
    expect(app.panels.ses_1.visible).toBe(OURS)
  })
})
