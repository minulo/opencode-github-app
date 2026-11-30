import { describe, expect, test } from "vitest"
import { checkGroups, hunkTail, issueEntries, pullEntries, talkOnly } from "../src/gui/conversation"
import { linkify } from "../src/gui/markdown"
import type { Check, Conversation, ReviewThread, TimelineEntry, TimelineItem } from "../src/shared/types"

const thread = (id: string, commentId: number, fields: Partial<ReviewThread> = {}): ReviewThread => ({
  id,
  path: "src/app.ts",
  line: 12,
  isResolved: false,
  isOutdated: false,
  comments: [{ id: commentId, author: "hubot", body: "Handle the empty case.", createdAt: "2026-11-28T10:30:00Z", url: "https://example.test/c" }],
  ...fields,
})

const comment: TimelineItem = { kind: "comment", id: "IC_1", author: "octocat", body: "A question.", createdAt: "2026-11-28T10:00:00Z" }
const review: TimelineItem = { kind: "review", id: "PRR_1", reviewId: 9001, author: "hubot", body: "Two things.", state: "CHANGES_REQUESTED", createdAt: "2026-11-28T11:00:00Z" }
const commit = (sha: string, at: string): TimelineItem => ({ kind: "commit", id: sha, sha, message: `commit ${sha}`, author: "Mona", createdAt: at })
const merged: TimelineItem = { kind: "event", id: "ME_1", event: "merged", actor: "minulo", text: "merged this", createdAt: "2026-11-29T09:00:00Z" }

const conversation = (items: TimelineItem[], comments: Conversation["comments"] = {}): Conversation => ({ items, comments })

describe("a pull request's conversation", () => {
  test("comments, reviews and events come in GitHub's order", () => {
    const entries = pullEntries({ timeline: [], threads: [] }, conversation([comment, review, merged]))
    expect(entries.map((entry) => entry.kind)).toEqual(["comment", "review", "event"])
  })

  test("a review carries the threads it started, each with the code it is about", () => {
    const entries = pullEntries(
      { timeline: [], threads: [thread("T1", 71), thread("T2", 72)] },
      conversation([review], { "71": { reviewId: 9001, diffHunk: "@@ -1 +1,2 @@\n a\n+b" }, "72": { reviewId: 9001 } }),
    )
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ kind: "review", threads: [{ id: "T1", diffHunk: "@@ -1 +1,2 @@\n a\n+b" }, { id: "T2" }] })
  })

  test("a thread whose review is not in the timeline still shows, at the time it was written", () => {
    const entries = pullEntries({ timeline: [], threads: [thread("T1", 71)] }, conversation([comment, merged], { "71": { reviewId: 4 } }))
    expect(entries.map((entry) => entry.kind)).toEqual(["comment", "thread", "event"])
  })

  test("a review that says nothing and started no thread is left out, as a reply to a thread is", () => {
    const reply: TimelineItem = { kind: "review", id: "PRR_2", reviewId: 9002, author: "minulo", body: "", state: "COMMENTED", createdAt: "2026-11-28T12:00:00Z" }
    const entries = pullEntries({ timeline: [], threads: [thread("T1", 71)] }, conversation([review, reply], { "71": { reviewId: 9001 } }))
    expect(entries.map((entry) => entry.kind)).toEqual(["review"])
  })

  test("an approval with no words is shown: the verdict is what matters", () => {
    const approval: TimelineItem = { kind: "review", id: "PRR_3", reviewId: 9003, author: "octocat", body: "", state: "APPROVED", createdAt: "2026-11-28T12:00:00Z" }
    expect(pullEntries({ timeline: [], threads: [] }, conversation([approval])).map((entry) => entry.kind)).toEqual(["review"])
  })

  test("commits pushed one after another are one entry", () => {
    const entries = pullEntries(
      { timeline: [], threads: [] },
      conversation([commit("a1", "2026-11-28T09:00:00Z"), commit("b2", "2026-11-28T09:01:00Z"), comment, commit("c3", "2026-11-28T10:30:00Z")]),
    )
    expect(entries.map((entry) => (entry.kind === "commits" ? entry.commits.map((item) => item.sha) : entry.kind))).toEqual([["a1", "b2"], "comment", ["c3"]])
  })

  test("before the timeline has loaded, or when it can't be, the comments and reviews the page already has are shown", () => {
    const timeline: TimelineEntry[] = [
      { id: "IC_1", type: "comment", author: "octocat", body: "A question.", createdAt: "2026-11-28T10:00:00Z" },
      { id: "PRR_1", type: "review", author: "hubot", body: "Two things.", createdAt: "2026-11-28T11:00:00Z", state: "CHANGES_REQUESTED" },
    ]
    const entries = pullEntries({ timeline, threads: [thread("T1", 71)] }, undefined)
    expect(entries.map((entry) => entry.kind)).toEqual(["comment", "thread", "review"])
  })
})

describe("an issue's conversation", () => {
  test("comments and events come in GitHub's order", () => {
    expect(issueEntries({ timeline: [] }, conversation([comment, merged])).map((entry) => entry.kind)).toEqual(["comment", "event"])
  })

  test("before the timeline has loaded, the comments the page already has are shown", () => {
    const timeline: TimelineEntry[] = [{ id: "IC_1", type: "comment", author: "octocat", body: "A question.", createdAt: "2026-11-28T10:00:00Z" }]
    expect(issueEntries({ timeline }, undefined)).toMatchObject([{ kind: "comment", item: { author: "octocat", body: "A question." } }])
  })
})

describe("the code a review comment is about", () => {
  const hunk = ["@@ -10,6 +10,8 @@ export function load() {", " const a = 1", " const b = 2", "-const c = 3", "+const c = 4", "+const d = 5", " return a"].join("\n")

  test("the last lines are shown, as on GitHub, with what each line is", () => {
    expect(hunkTail(hunk, 4)).toEqual([
      { type: "del", text: "const c = 3" },
      { type: "add", text: "const c = 4" },
      { type: "add", text: "const d = 5" },
      { type: "context", text: "return a" },
    ])
  })

  test("a short hunk is shown whole, without its header", () => {
    expect(hunkTail("@@ -1 +1,2 @@\n a\n+b", 4)).toEqual([
      { type: "context", text: "a" },
      { type: "add", text: "b" },
    ])
  })

  test("no hunk, no lines", () => {
    expect(hunkTail(undefined, 4)).toEqual([])
  })
})

describe("references in a comment become links the panel can follow", () => {
  test("a number is an issue or pull request of the same repository", () => {
    expect(linkify("Fixes #12 and closes (#13).", "acme/app")).toBe(
      "Fixes [#12](https://github.com/acme/app/issues/12) and closes ([#13](https://github.com/acme/app/issues/13)).",
    )
  })

  test("a repository and a number is one of that repository's", () => {
    expect(linkify("See acme/tools#4.", "acme/app")).toBe("See [acme/tools#4](https://github.com/acme/tools/issues/4).")
  })

  test("code is left alone", () => {
    expect(linkify("Use `#12` here:\n\n```\ncolor: #123\n```\n", "acme/app")).toBe("Use `#12` here:\n\n```\ncolor: #123\n```\n")
  })

  test("links and addresses are left alone", () => {
    const text = "[#12](https://example.test/x) and https://github.com/acme/app/pull/7#issuecomment-9 and <https://example.test/#5>"
    expect(linkify(text, "acme/app")).toBe(text)
  })

  test("a number inside a word or a heading mark is not a reference", () => {
    expect(linkify("abc#12 and # 12 and C#7", "acme/app")).toBe("abc#12 and # 12 and C#7")
  })
})

describe("checks, grouped as the Copilot app groups them", () => {
  const check = (name: string, state: Check["state"]): Check => ({ name, state, status: state === "pending" ? "in_progress" : "completed", conclusion: state === "pending" ? null : state })

  test("failing ones first, then running, then successful, then skipped, with empty groups left out", () => {
    const groups = checkGroups([check("lint", "success"), check("docs", "neutral"), check("unit", "failure"), check("build", "pending"), check("types", "success")])

    expect(groups.map((group) => [group.label, group.checks.map((entry) => entry.name)])).toEqual([
      ["Failing", ["unit"]],
      ["In progress", ["build"]],
      ["Successful", ["lint", "types"]],
      ["Skipped", ["docs"]],
    ])
    expect(checkGroups([check("lint", "success")]).map((group) => group.label)).toEqual(["Successful"])
  })

  test("what needs attention is open, and the rest is folded away while something does", () => {
    const groups = checkGroups([check("lint", "success"), check("docs", "neutral"), check("unit", "failure"), check("build", "pending")])

    expect(Object.fromEntries(groups.map((group) => [group.label, group.open]))).toEqual({ Failing: true, "In progress": true, Successful: false, Skipped: false })
  })

  test("when nothing needs attention, the successful checks are open", () => {
    const groups = checkGroups([check("lint", "success"), check("docs", "neutral")])

    expect(Object.fromEntries(groups.map((group) => [group.label, group.open]))).toEqual({ Successful: true, Skipped: false })
  })
})

describe("a conversation with only what people said", () => {
  test("keeps comments, reviews and threads, and how the pull request ended", () => {
    const pushed: TimelineItem = { kind: "event", id: "E_2", event: "head_ref_force_pushed", actor: "minulo", text: "force-pushed the branch", createdAt: "2026-11-28T12:00:00Z" }
    const entries = pullEntries({ timeline: [], threads: [thread("T_1", 1)] }, conversation([commit("a1", "2026-11-28T09:00:00Z"), comment, review, pushed, merged]))

    expect(entries.map((entry) => entry.kind)).toEqual(["commits", "comment", "thread", "review", "event", "event"])
    expect(talkOnly(entries).map((entry) => (entry.kind === "event" ? entry.item.event : entry.kind))).toEqual(["comment", "thread", "review", "merged"])
  })
})
