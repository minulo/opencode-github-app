import { describe, expect, test } from "vitest"
import {
  back,
  canBack,
  canForward,
  crumbs,
  current,
  decode,
  encode,
  forward,
  HOME,
  initial,
  parseUrl,
  replace,
  urlOf,
  visit,
  type Route,
} from "../src/gui/nav"

const pull: Route = { page: "pull", repo: "acme/app", number: 7 }
const issue: Route = { page: "issue", repo: "acme/app", number: 3 }
const repo: Route = { page: "repo", repo: "acme/app" }

describe("the panel's history", () => {
  test("it starts at home with nowhere to go back or forward to", () => {
    expect(current(initial)).toEqual(HOME)
    expect(canBack(initial)).toBe(false)
    expect(canForward(initial)).toBe(false)
  })

  test("visiting a page makes it the current one, and back returns to where you were", () => {
    const history = visit(visit(initial, repo), pull)
    expect(current(history)).toEqual(pull)
    expect(current(back(history))).toEqual(repo)
    expect(current(back(back(history)))).toEqual(HOME)
  })

  test("forward returns to the page you came back from", () => {
    const history = back(visit(visit(initial, repo), pull))
    expect(canForward(history)).toBe(true)
    expect(current(forward(history))).toEqual(pull)
  })

  test("visiting a page after going back drops the pages that were ahead", () => {
    const history = visit(back(visit(visit(initial, repo), pull)), issue)
    expect(current(history)).toEqual(issue)
    expect(canForward(history)).toBe(false)
    expect(current(back(history))).toEqual(repo)
  })

  test("another tab of the page you are on replaces it, so back does not walk through tabs", () => {
    const history = visit(visit(visit(initial, pull), { ...pull, tab: "files" }), { ...pull, tab: "checks" })
    expect(current(history)).toEqual({ ...pull, tab: "checks" })
    expect(current(back(history))).toEqual(HOME)
  })

  test("back at the start and forward at the end stay where they are", () => {
    expect(back(initial)).toEqual(initial)
    const history = visit(initial, pull)
    expect(forward(history)).toEqual(history)
  })

  test("a redirect takes the place of the page it came from", () => {
    const history = replace(visit(visit(initial, repo), issue), pull)
    expect(current(history)).toEqual(pull)
    expect(current(back(history))).toEqual(repo)
    expect(canForward(history)).toBe(false)
  })

  test("it keeps the last fifty pages", () => {
    let history = initial
    for (let number = 1; number <= 80; number++) history = visit(history, { page: "issue", repo: "acme/app", number })
    expect(history.entries.length).toBe(50)
    expect(current(history)).toEqual({ page: "issue", repo: "acme/app", number: 80 })
  })
})

describe("GitHub links the panel can show itself", () => {
  test.each([
    ["https://github.com/acme/app/pull/7", pull],
    ["https://github.com/acme/app/pull/7/files", { ...pull, tab: "files" }],
    ["https://github.com/acme/app/pull/7/changes", { ...pull, tab: "files" }],
    ["https://github.com/acme/app/pull/7/commits", { ...pull, tab: "commits" }],
    ["https://github.com/acme/app/pull/7/checks", { ...pull, tab: "checks" }],
    ["https://github.com/acme/app/pull/7#issuecomment-123", pull],
    ["https://github.com/acme/app/pull/7#discussion_r99", pull],
    ["https://github.com/acme/app/issues/3", issue],
    ["https://github.com/acme/app/issues/3?notification_referrer_id=1", issue],
    ["https://github.com/acme/app", repo],
    ["https://github.com/acme/app/", repo],
    ["https://github.com/acme/app/pulls", { ...repo, tab: "pulls" }],
    ["https://github.com/acme/app/issues", { ...repo, tab: "issues" }],
    ["http://www.github.com/acme/app/pull/7", pull],
  ])("%s", (href, route) => {
    expect(parseUrl(href)).toEqual(route)
  })

  test.each([
    "https://github.com/acme/app/blob/main/README.md",
    "https://github.com/acme/app/commit/0f5571e",
    "https://github.com/acme/app/actions/runs/1",
    "https://github.com/acme",
    "https://github.com/settings/profile",
    "https://github.com/orgs/acme/people",
    "https://example.com/acme/app/pull/7",
    "https://gist.github.com/acme/app/pull/7",
    "mailto:someone@example.com",
    "README.md",
    "",
  ])("%s is left to the browser", (href) => {
    expect(parseUrl(href)).toBeUndefined()
  })

  test("a page's address on GitHub", () => {
    expect(urlOf(pull)).toBe("https://github.com/acme/app/pull/7")
    expect(urlOf({ ...pull, tab: "files" })).toBe("https://github.com/acme/app/pull/7/files")
    expect(urlOf(issue)).toBe("https://github.com/acme/app/issues/3")
    expect(urlOf({ ...repo, tab: "issues" })).toBe("https://github.com/acme/app/issues")
    expect(urlOf(repo)).toBe("https://github.com/acme/app")
    expect(urlOf(HOME)).toBeUndefined()
  })

  test("every address the panel writes is one it reads back", () => {
    for (const route of [pull, { ...pull, tab: "commits" as const }, issue, repo, { ...repo, tab: "pulls" as const }])
      expect(parseUrl(urlOf(route)!)).toEqual(route)
  })
})

describe("the trail above a page", () => {
  test("home is the trail's start", () => {
    expect(crumbs(HOME)).toEqual([{ label: "GitHub", route: HOME }])
  })

  test("a pull request sits under its repository's pull requests", () => {
    expect(crumbs(pull)).toEqual([
      { label: "GitHub", route: HOME },
      { label: "acme/app", route: repo },
      { label: "Pull requests", route: { ...repo, tab: "pulls" } },
      { label: "#7", route: pull },
    ])
  })

  test("an issue sits under its repository's issues", () => {
    expect(crumbs(issue).map((crumb) => crumb.label)).toEqual(["GitHub", "acme/app", "Issues", "#3"])
  })

  test("a repository sits under home", () => {
    expect(crumbs({ ...repo, tab: "issues" }).map((crumb) => crumb.label)).toEqual(["GitHub", "acme/app"])
  })
})

describe("a history written down and read back", () => {
  const pull: Route = { page: "pull", repo: "acme/app", number: 7, tab: "files" }
  const visited = visit(visit(visit(initial, { page: "repo", repo: "acme/app", tab: "issues" }), pull), { page: "issue", repo: "acme/app", number: 3 })

  test("comes back as it was, place on screen included", () => {
    const history = back(visited)

    expect(decode(encode(history))).toEqual(history)
    expect(current(decode(encode(history)))).toEqual(pull)
  })

  test.each([
    ["nothing", undefined],
    ["an empty text", ""],
    ["text that is not JSON", "{nope"],
    ["JSON of another shape", JSON.stringify({ entries: "home", index: 0 })],
    ["no pages at all", JSON.stringify({ entries: [], index: 0 })],
    ["a place past the last page", JSON.stringify({ entries: [HOME], index: 3 })],
    ["a place that is not a whole number", JSON.stringify({ entries: [HOME], index: 0.5 })],
    ["a page it does not know", JSON.stringify({ entries: [HOME, { page: "wiki", repo: "acme/app" }], index: 1 })],
    ["a repository that is not owner/name", JSON.stringify({ entries: [{ page: "repo", repo: "../../etc" }], index: 0 })],
    ["a pull request without a number", JSON.stringify({ entries: [{ page: "pull", repo: "acme/app" }], index: 0 })],
    ["a tab the page does not have", JSON.stringify({ entries: [{ page: "pull", repo: "acme/app", number: 7, tab: "wiki" }], index: 0 })],
  ])("%s reads as a fresh history", (_, text) => {
    expect(decode(text)).toEqual(initial)
  })

  test("only what a page's address is made of is read", () => {
    const text = JSON.stringify({ entries: [{ page: "issue", repo: "acme/app", number: 3, extra: "<script>" }], index: 0 })

    expect(decode(text).entries).toEqual([{ page: "issue", repo: "acme/app", number: 3 }])
  })
})
