import { afterEach, expect, test, vi } from "vitest"
import { CHAT, SESSION, Screen, closeAll, start, startAt, until, type App, type Options } from "./host"

afterEach(() => {
  vi.useRealTimers()
  laid.clear()
  closeAll()
})

const ROW = `list:${SESSION.id}`
type Handler = (event: object) => void

const nodeOf = (app: App, key: string) => app.panel().nodes.find((node) => node.props.key === key)
/** The list, with a session of a long name that is not the one on screen, unless `selected`. */
const open = async (options: Options & { selected?: boolean } = {}) => {
  const app = await start({ sessions: options.selected ? [SESSION, CHAT] : [CHAT, SESSION], ...options })
  await until(() => nodeOf(app, `${ROW}:row`))
  return app
}
const point = (app: App, entered: boolean, key = `${ROW}:row`) => (nodeOf(app, key)!.props.onHover as Handler)({ kind: "hover", entered })
const laid = new Set<string>()
/** The app has laid the name out, and says how far it reaches past its room. It says so once for each key. */
const lay = (app: App, past: number) => {
  const copy = nodeOf(app, `${ROW}:name`)!.children.find((node) => node.props.key?.startsWith(`${ROW}:measure:`))
  if (copy && !laid.has(copy.props.key!)) {
    laid.add(copy.props.key!)
    ;(copy.props.onScroll as Handler)({ kind: "scroll", x: 0, maxX: past })
  }
  return !!copy
}
const slid = (app: App) => Math.abs(Number(nodeOf(app, `${ROW}:name`)!.children[0].props.ml ?? 0))

test("a name too long for its row slides to its end while the row is pointed at, and goes back after", async () => {
  const app = await open()
  expect(lay(app, 30)).toBe(false)

  point(app, true)
  expect(lay(app, 30)).toBe(true)
  expect(slid(app)).toBe(0)

  const between = Number(await until(() => slid(app) > 0 && slid(app)))
  expect(between).toBeLessThan(30)
  await until(() => slid(app) === 30)

  point(app, false)
  await until(() => slid(app) === 0)

  // Every time, not only the first.
  point(app, true)
  lay(app, 30)
  await until(() => slid(app) === 30)
})

test("a name that fits stays where it is", async () => {
  const app = await open()
  point(app, true)
  lay(app, 0)

  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(slid(app)).toBe(0)
})

test("the name of the session on screen slides to its end and back by itself, with a rest at each side", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  const app = await open({ selected: true, pause: 5 })
  lay(app, 3)
  const from = Date.now()
  // The rests are short here; the clock says how long they were.
  const pass = async (check: () => boolean) => {
    for (let turn = 0; turn < 400 && !check(); turn++) {
      vi.setSystemTime(Date.now() + 40)
      app.panel()
      await new Promise((resolve) => setTimeout(resolve, 3))
    }
    expect(check()).toBe(true)
  }
  await pass(() => slid(app) === 3)
  expect(Date.now() - from).toBeGreaterThanOrEqual(3000)
  const at = Date.now()
  await pass(() => slid(app) === 0)
  expect(Date.now() - at).toBeGreaterThanOrEqual(2900)
})

test("with less motion asked for, names keep still and lists stop at their ends", async () => {
  const app = await open({ still: true, selected: true })
  point(app, true)
  expect(lay(app, 30)).toBe(false)
  roll(app, 0, 0)
  expect(wheel(app)).toBeUndefined()
})

const roll = (app: App, y: number, maxY: number) => (nodeOf(app, "list:scroll")!.props.onScroll as Handler)({ kind: "scroll", y, maxY })
const wheel = (app: App) => nodeOf(app, "list:scroll:edge")!.props.onScroll as Handler | undefined
const stretched = (app: App) => (nodeOf(app, "list:scroll")!.children.find((node) => node.props.key === "view")!.props.offset as { y: number }).y

test("a list gives when it is pulled past its top, and eases back", async () => {
  const app = await open()
  roll(app, 0, 500)

  for (let turn = 0; turn < 5; turn++) wheel(app)!({ kind: "scroll", dx: 0, dy: 40, precise: true })

  await until(() => stretched(app) > 5)
  expect(stretched(app)).toBeLessThan(72)
  await until(() => stretched(app) === 0)
})

test("a list that comes to its end with some speed goes a little past it", async () => {
  const app = await open()
  for (let y = 300; y <= 500; y += 40) {
    roll(app, y, 500)
    await new Promise((resolve) => setTimeout(resolve, 12))
  }
  await until(() => stretched(app) < -2)
  await until(() => stretched(app) === 0)
})

test("a list at its end leaves the wheel to the app once it is turned the other way", async () => {
  const app = await open()
  roll(app, 0, 500)

  wheel(app)!({ kind: "scroll", dx: 0, dy: -10, precise: true })
  expect(wheel(app)).toBeUndefined()
  expect(stretched(app)).toBe(0)

  // Still at its top a moment later, it can be pulled again.
  await until(() => wheel(app))
  roll(app, 80, 500)
  expect(wheel(app)).toBeUndefined()
})

test("a list with nothing to scroll gives both ways", async () => {
  const app = await open()
  roll(app, 0, 0)
  wheel(app)!({ kind: "scroll", dx: 0, dy: -60, precise: true })
  await until(() => stretched(app) < -3)
})

test("a mouse wheel with notches loses none of them: a list at rest leaves them all to the app", async () => {
  const app = await open({ platform: "windows" })
  roll(app, 0, 500)
  expect(wheel(app)).toBeUndefined()
})

test("a card with the whole name shows once the pointer rests on a row, and goes when the row is pressed", async () => {
  const app = await open()
  const card = () => nodeOf(app, `${ROW}:card`)
  expect(card()).toBeUndefined()

  point(app, true)
  await until(card)
  const shown = new Screen(card())
  expect(shown.has(SESSION.title)).toBe(true)
  expect(shown.has("acme/app")).toBe(true)
  ;(nodeOf(app, `${ROW}:row`)!.props.onPress as Handler)({ kind: "press" })
  expect(card()).toBeUndefined()
  point(app, false)
  expect(card()).toBeUndefined()
})

test("a pull request's card starts its description as soon as that is read", async () => {
  const app = await startAt({ page: "repo", repo: "acme/app" })
  const row = await until(() => app.panel().nodes.find((node) => node.props.key?.endsWith("#7:row")))
  ;(row.props.onHover as Handler)({ kind: "hover", entered: true })

  const card = await until(() => app.panel().nodes.find((node) => node.props.key?.endsWith("#7:card")))
  expect(new Screen(card).has("acme/app #7")).toBe(true)
  await until(() => new Screen(app.panel().nodes.find((node) => node.props.key?.endsWith("#7:card"))).has("Uploads failed for good on the first dropped connection. This retries"))
  expect(app.called("pull")).toHaveLength(1)
})

test("only the list is drawn again while something in it moves", async () => {
  const app = await open()
  const page = () => app.panel().nodes.find((node) => node.props.key === "view" && !new Screen(node).has(SESSION.title))?.children[0].children[0]
  const before = await until(page)

  point(app, true)
  lay(app, 30)
  await until(() => slid(app) > 0)

  expect(page()).toBe(before)
})
