import { afterEach, describe, expect, test } from "vitest"
import type { Item, PullSummary } from "../../src/shared/types"
import { handlers } from "../fixtures"
import { CHAT, closeAll, start, until, type App, type Options } from "./host"

afterEach(closeAll)

const pull = (fields: Partial<PullSummary> = {}): PullSummary => ({
  kind: "pull",
  repo: "canonical/rockcraft",
  number: 1289,
  title: "docs: make tutorials architecture-agnostic",
  url: "https://github.com/canonical/rockcraft/pull/1289",
  author: "minulo",
  isDraft: false,
  state: "OPEN",
  headRef: "issue-1280-tutorials",
  baseRef: "main",
  updatedAt: "2026-11-27T10:00:00Z",
  checks: "failure",
  reviewDecision: "REVIEW_REQUIRED",
  additions: 56,
  deletions: 9,
  comments: 2,
  ...fields,
})

/** The home page alone, in a chat. */
const home = (answers: Options["answers"] = {}) => start({ closed: true, sessions: [CHAT], answers })
/** The home page's pull requests, with these in the list. */
async function pulls(...items: Item[]) {
  const app = await home({ search: () => ({ items }) })
  await app.press("Pull requests")
  await app.shows(items[0].title)
  return app
}
const row = (app: App) => app.panel().within("hub:pull:canonical/rockcraft#1289")

describe("the home page", () => {
  test("Pull requests opens on Authored by me, and another list loads its own GitHub search", async () => {
    const app = await home({
      search: (input: { query: string }) => ({ items: input.query.includes("review-requested") ? [pull({ number: 80, title: "fix(docs): remove rst2html" })] : [pull()] }),
    })

    await app.press("Pull requests")
    await app.shows("docs: make tutorials architecture-agnostic")
    await app.press("Review requests")
    await app.shows("fix(docs): remove rst2html")

    expect(app.called("search")).toEqual([{ query: "is:open is:pr author:@me" }, { query: "is:open is:pr review-requested:@me" }])
    await app.press("fix(docs): remove rst2html")
    expect(app.trail()).toBe("canonical/rockcraft / Pull requests / #80")
  })

  test("the list chosen last is the one it opens on after a restart", async () => {
    const first = await home()
    await first.press("Pull requests")
    await first.press("Involves me")

    const second = await start({ closed: true, sessions: [CHAT], kept: first.memory })
    second.panel()
    await until(() => second.called("search").length)

    expect(second.called("search")).toEqual([{ query: "is:open is:pr involves:@me" }])
  })

  test("a search of GitHub is a list of its own, and Escape puts it away", async () => {
    const app = await home()
    await app.press("Pull requests")

    await app.type("Search", "retry", { enter: true })
    await until(() => app.called("search").some((input) => input.query === "is:pr retry"))
    expect(app.panel().buttons).toContain("Search: retry")

    app.key("Search", "Escape")
    expect(app.panel().buttons).not.toContain("Search: retry")
  })

  test("a pull request's row shows its labels, and the lines it adds and removes", async () => {
    const app = await pulls(pull({ labels: [{ name: "Libraries: Out of sync", color: "d73a4a" }, { name: "help wanted", color: "008672" }] }))

    const lines = row(app).text.split("\n")
    for (const words of ["Libraries: Out of sync", "help wanted", "+56", "−9"]) expect(lines).toContain(words)
    expect(row(app).nodes.some((node) => node.props.help === "56 lines added, 9 removed")).toBe(true)
  })

  test("past three labels, a row shows how many more, and names them on hover", async () => {
    const app = await pulls(pull({ labels: ["bug", "docs", "ci", "Libraries: OK", "help wanted"].map((name) => ({ name, color: "888888" })) }))

    expect(row(app).has("ci")).toBe(true)
    expect(row(app).has("Libraries: OK")).toBe(false)
    expect(row(app).nodes.find((node) => node.words === "+2")!.props.help).toBe("Libraries: OK, help wanted")
  })

  test("a pull request's row shows who worked on its branch: three faces, then how many more, with initials for a picture that fails", async () => {
    const contributors = ["minulo", "weiiwang01", "Thanhphan1147", "DeeKay3"].map((login) => ({ login, name: login, avatar: `https://avatars.githubusercontent.com/${login}` }))
    const app = await pulls(pull({ contributors }))

    const pictures = row(app).nodes.filter((node) => node.type === "image")
    expect(pictures.map((image) => image.props.src)).toEqual(contributors.slice(0, 3).map((person) => person.avatar))
    expect(pictures[0].children[0].children[0].words).toBe("MI")
    expect(row(app).has("+1")).toBe(true)
    expect(row(app).nodes.some((node) => node.props.label === "Worked on by @minulo, @weiiwang01, @Thanhphan1147, @DeeKay3")).toBe(true)
  })

  test("a list that fails shows why with a retry, and the retry loads it", async () => {
    let attempts = 0
    const app = await home({
      search: () => {
        if (attempts++ === 0) throw { type: "failed", message: "API rate limit exceeded", data: { code: "command_failed" } }
        return { items: [pull()] }
      },
    })
    await app.press("Pull requests")
    await app.shows("API rate limit exceeded")
    expect(app.panel().has("Couldn't load this list.")).toBe(true)

    await app.press("Try again")

    await app.shows("docs: make tutorials architecture-agnostic")
    expect(app.panel().has("API rate limit exceeded")).toBe(false)
  })

  test("Issues lists what GitHub returns for Assigned to me and leaves pull requests out", async () => {
    const issue: Item = {
      kind: "issue",
      repo: "canonical/rockcraft",
      number: 1280,
      title: "Docs: tutorials assume an amd64 host",
      url: "https://github.com/canonical/rockcraft/issues/1280",
      author: "minulo",
      state: "OPEN",
      labels: [],
      updatedAt: "2026-11-21T10:00:00Z",
      comments: 0,
    }
    const app = await home({ search: () => ({ items: [issue, pull()] }) })

    await app.press("Issues")

    await app.shows("Docs: tutorials assume an amd64 host")
    expect(app.panel().has("docs: make tutorials architecture-agnostic")).toBe(false)
    expect(app.called("search")).toEqual([{ query: "is:open is:issue assignee:@me" }])
  })

  test("resting on a row reads its page, so it opens filled in; passing over a row reads nothing", async () => {
    const app = await pulls(pull())
    const hover = (entered: boolean) => (row(app).nodes.find((node) => node.props.onHover)!.props.onHover as (event: object) => void)({ entered })

    hover(true)
    hover(false)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(app.called("pull")).toEqual([])

    hover(true)
    await until(() => app.called("pull").length)
    expect(app.called("pull")).toEqual([{ repo: "canonical/rockcraft", number: 1289 }])
    await new Promise((resolve) => setTimeout(resolve, 20))
    void app.press("docs: make tutorials architecture-agnostic #1289")
    await until(() => app.trail().includes("Pull requests"))
    expect(app.panel().nodes.some((node) => node.props.role === "status" && node.props.label === "Loading")).toBe(false)
  })

  test("when the GitHub CLI isn't ready, the page says how to fix it instead of showing empty lists", async () => {
    const app = await home({ status: () => ({ ok: false, error: "gh: command not found" }) })

    await app.shows("The GitHub CLI isn't ready.")

    expect(app.panel().has("gh: command not found")).toBe(true)
    expect(app.panel().has("gh auth login")).toBe(true)
    expect(app.panel().find("Search")).toBeUndefined()
  })

  test("a plugin that is still loading when the panel asks is asked again, so the page fills in", async () => {
    let asked = 0
    const app = await home({
      sessions: () => {
        if (asked++ === 0) throw { type: "rpc.unavailable", message: "RPC is unavailable: github-app" }
        return handlers.sessions()
      },
    })

    await app.shows("What does the limiter do?")

    expect(asked).toBe(2)
  })

  test("Notifications opens one about a pull request in the panel, and any other in the browser", async () => {
    const item = { reason: "mention", unread: true, updatedAt: "2026-11-27T10:00:00Z", repo: "acme/app" }
    const items = [
      { ...item, id: "1", kind: "pull", number: 7, title: "Retry the upload", url: "https://github.com/acme/app/pull/7" },
      { ...item, id: "2", kind: "release", title: "v2.0", url: "https://github.com/acme/app/releases/v2.0" },
    ]
    const app = await home({ notifications: () => ({ items }) })
    await app.press("Notifications")

    await app.press("v2.0", app.dialog)
    expect(app.external).toEqual(["https://github.com/acme/app/releases/v2.0"])
    await app.press("Retry the upload", app.dialog)
    expect(app.dialogId()).toBeUndefined()
    expect(app.trail()).toBe("acme/app / Pull requests / #7")
  })
})
