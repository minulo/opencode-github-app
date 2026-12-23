import { afterEach, expect, test, vi } from "vitest"
import { SESSION, closeAll, start, until, type App } from "./host"
import { entry, server } from "./sessions"

afterEach(() => {
  vi.useRealTimers()
  closeAll()
})

type Node = ReturnType<App["panel"]>["nodes"][number]
type Handler = (event: object) => void

const all = [
  entry("ses_one", { title: "Retry uploads", repo: "acme/app", status: "running", updatedAt: 50 }),
  entry("ses_two", { title: "Spike", repo: "acme/app", status: "running", updatedAt: 40 }),
]
const open = (options = {}) =>
  start({ sessions: [SESSION, ...all.map(({ id, directory, title }) => ({ id, directory, title }))], answers: server(all), ...options })

const starts = (app: App, start: string) => app.panel().nodes.filter((node) => node.props.key?.startsWith(start))
const arc = (app: App, id: string): Node | undefined => starts(app, `list:${id}:working:`)[0]
/** The band of light over a session's words: how its first window moves. */
const band = (app: App, id: string): Node | undefined => starts(app, `list:${id}:words:`)[0]
const looped = (app: App, id: string) => !!arc(app, id)?.props.loop

test("marks go by one clock: they all start over together, and one that comes later joins where the others are", async () => {
  const app = await open()
  await until(() => looped(app, "ses_one") && looped(app, "ses_two"))
  const round = (id: string) => arc(app, id)!.props.key!.split(":").pop()
  expect(round("ses_one")).toBe(round("ses_two"))
  const before = round("ses_one")

  // One goes from the screen and comes back, so the app would start its loop at another time than the other's.
  await app.press("Collapse acme/app")
  app.panel()
  await app.press("Expand acme/app")
  const [one, two] = [arc(app, "ses_one")!, arc(app, "ses_two")!]
  expect(one.props.loop).toBeUndefined()
  expect(one.props.rotate).toBeCloseTo(Number(two.props.rotate), -1)

  await until(() => looped(app, "ses_one") && looped(app, "ses_two"))
  expect(round("ses_one")).toBe(round("ses_two"))
  expect(round("ses_one")).not.toBe(before)
})

test("everything that repeats does so in one beat, and the light over words of any length is at one place", async () => {
  const app = await open()
  await until(() => looped(app, "ses_one"))
  const loops = app.panel().nodes.map((node) => node.props.loop as string | undefined).filter((loop) => loop !== undefined)

  // An arc turns twice in the 1.8 seconds that everything else takes.
  for (const loop of loops) expect(loop).toMatch(/^(spin:0\.9$|blink:1\.8:|slide:1\.8:)/)
  expect(app.panel().nodes.some((node) => node.props.spin)).toBe(false)
  expect(band(app, "ses_one")!.props.loop).toBe(band(app, "ses_two")!.props.loop)
})

test("with less motion asked for, marks keep still at full strength", async () => {
  const app = await open({ still: true })
  await until(() => app.panel().has("Working"))

  expect(app.panel().nodes.some((node) => node.props.loop)).toBe(false)
})

test("the names of the repository and the session on screen set out and return as one, and the shorter waits for the longer", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  const app = await start({ pause: 5 })
  app.link("https://github.com/acme/app/pull/7")
  const [session, repo] = [`list:${SESSION.id}`, "folder:acme/app"]
  const nodeOf = (key: string) => app.panel().nodes.find((node) => node.props.key === key)
  await until(() => nodeOf(`${session}:name`) && nodeOf(`${repo}:name`))
  const lay = (key: string, maxX: number) =>
    (nodeOf(`${key}:name`)!.children.find((node) => node.props.key?.startsWith(`${key}:measure:`))!.props.onScroll as Handler)({ kind: "scroll", x: 0, maxX })
  lay(session, 40)
  lay(repo, 10)
  const slid = (key: string) => Math.abs(Number(nodeOf(`${key}:name`)!.children[0].props.ml ?? 0))
  const seen: [number, number][] = []
  const pass = async (check: (long: number, short: number) => boolean) => {
    for (let turn = 0; turn < 600; turn++) {
      const at: [number, number] = [slid(session), slid(repo)]
      seen.push(at)
      if (check(...at)) return
      vi.setSystemTime(Date.now() + 40)
      await new Promise((resolve) => setTimeout(resolve, 3))
    }
    expect.fail("the names never got there")
  }

  await pass((long, short) => long === 40 && short === 10)
  // On the way out they are side by side until the shorter has arrived.
  for (const [long, short] of seen) expect(short).toBeCloseTo(Math.min(long, 10), 5)
  seen.length = 0
  await pass((long, short) => long === 0 && short === 0)
  // They leave together again: neither is on its way while the other still rests.
  for (const [long, short] of seen) expect(short).toBeCloseTo(Math.max(0, 10 - (40 - long)), 5)
})

test("a page you go to fades in, and one that comes with another session is there at once", async () => {
  const app = await open()
  const strength = () => app.panel().nodes.find((node) => node.props.key?.startsWith("page:"))!.props.opacity
  await until(() => strength() === 1)

  app.link("https://github.com/acme/app/pull/7")
  expect(strength()).toBeLessThan(1)
  await until(() => strength() === 1)

  app.route("ses_two")
  expect(strength()).toBe(1)
})
