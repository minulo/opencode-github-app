import { afterEach, expect, test } from "vitest"
import { CHAT, SESSION, closeAll, settled, start, startAt, until, type App } from "./host"

afterEach(closeAll)

/** The scrolling part whose key ends like this, as it is drawn now. */
const part = (app: App, key: string) =>
  until(() => app.panel().nodes.find((node) => node.props.scrollY && node.props.key?.endsWith(key)), `the scrolling part ${key}`)

const scrollTo = async (app: App, key: string, y: number) => ((await part(app, key)).props.onScroll as (event: object) => void)({ kind: "scroll", y })

/**
 * Where the app puts a part it has just made: its top, unless the part sticks to its bottom, which is then as far down
 * as what is above its last view.
 */
const startsAt = async (app: App, key: string) => {
  const { props, children } = await part(app, key)
  return props.stickBottom ? children[0].props.h : 0
}

/** Waits until a part that was put back in its place can be scrolled again. */
const released = async (app: App, key: string) => {
  while ((await part(app, key)).props.stickBottom) await settled()
}

test("the session list stays where it is when a session is opened, and can be scrolled right after", async () => {
  const app = await start({ sessions: [SESSION, CHAT] })
  await scrollTo(app, "list:scroll", 300)

  app.route(CHAT.id)

  expect(await startsAt(app, "list:scroll")).toBe(300)
  await released(app, "list:scroll")
  await scrollTo(app, "list:scroll", 120)
  app.route(SESSION.id)
  expect(await startsAt(app, "list:scroll")).toBe(120)
})

test("a page is where you left it when you come back to its session", async () => {
  const app = await startAt({ page: "pull", repo: "acme/app", number: 7 }, { sessions: [CHAT, SESSION] })
  await scrollTo(app, "conversation:scroll", 250)

  app.route(SESSION.id)
  app.panel()
  app.route(CHAT.id)

  expect(await startsAt(app, "conversation:scroll")).toBe(250)
})

test("a page you go to in the same session starts at its top", async () => {
  const app = await startAt({ page: "pull", repo: "acme/app", number: 7 })
  await scrollTo(app, "conversation:scroll", 250)

  app.emit("open", { sessionID: CHAT.id, route: { page: "repo", repo: "acme/app" } })
  await part(app, "pulls:scroll")
  app.emit("open", { sessionID: CHAT.id, route: { page: "pull", repo: "acme/app", number: 7 } })

  expect(await startsAt(app, "conversation:scroll")).toBe(0)
})

test("what the list shows is in view while it is put back in its place, so it never goes blank", async () => {
  const app = await start({ sessions: [SESSION, CHAT] })
  await scrollTo(app, "list:scroll", 300)

  app.route(CHAT.id)

  // The view is all there is under the empty stretch, and cuts off what is outside it: its content has to start 300 above.
  const [above, view] = (await part(app, "list:scroll")).children
  expect(above.props).toMatchObject({ h: 300 })
  expect(view.props).toMatchObject({ h: "full", clip: true })
  expect(view.children[0].props.pin).toMatchObject({ top: -300 })
})
