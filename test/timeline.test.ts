import { describe, expect, test } from "vitest"
import { toCommits, toConversation, toTimeline } from "../src/server/timeline"

const user = (login: string) => ({ login, id: 1, html_url: `https://github.com/${login}` })

// The first three are events GitHub returned for a real pull request, trimmed. The rest follow GitHub's
// documentation of timeline events: https://docs.github.com/en/rest/using-the-rest-api/issue-event-types
const committed = {
  event: "committed",
  sha: "34ba6b508ffd477e43fd1ecfb32502d6926cb79e",
  node_id: "C_kwDOWAewD9oAKDM0YmE2YjUw",
  html_url: "https://github.com/acme/app/commit/34ba6b508ffd477e43fd1ecfb32502d6926cb79e",
  message: "docs: add the MIT licence file\n\npackage.json already says MIT.",
  author: { name: "Mona", email: "mona@example.com", date: "2026-11-29T23:54:22Z" },
  committer: { name: "Mona", email: "mona@example.com", date: "2026-11-29T23:54:30Z" },
}
const merged = { event: "merged", id: 37642822903, node_id: "ME_1", actor: user("minulo"), commit_id: "d16c987", created_at: "2026-11-29T23:55:39Z" }
const closed = { event: "closed", id: 37642822973, node_id: "CE_1", actor: user("minulo"), commit_id: null, created_at: "2026-11-29T23:55:40Z" }
const commented = {
  event: "commented",
  id: 501,
  node_id: "IC_501",
  user: user("octocat"),
  actor: user("octocat"),
  body: "Looks good. One question about the fallback.",
  created_at: "2026-11-28T10:00:00Z",
  html_url: "https://github.com/acme/app/pull/7#issuecomment-501",
}
const reviewed = {
  event: "reviewed",
  id: 9001,
  node_id: "PRR_9001",
  user: user("hubot"),
  body: "Please handle the empty case.",
  state: "changes_requested",
  submitted_at: "2026-11-28T11:00:00Z",
  html_url: "https://github.com/acme/app/pull/7#pullrequestreview-9001",
}

describe("GitHub's timeline as the panel shows it", () => {
  test("a commit keeps its first line, its author and when it was pushed", () => {
    expect(toTimeline([committed])).toEqual([
      {
        kind: "commit",
        id: committed.sha,
        sha: committed.sha,
        message: "docs: add the MIT licence file",
        author: "Mona",
        createdAt: "2026-11-29T23:54:30Z",
        url: committed.html_url,
      },
    ])
  })

  test("a comment keeps its author, text and address", () => {
    expect(toTimeline([commented])).toEqual([
      { kind: "comment", id: "IC_501", author: "octocat", body: commented.body, createdAt: commented.created_at, url: commented.html_url },
    ])
  })

  test("a review keeps its verdict in the form the rest of the plugin uses", () => {
    expect(toTimeline([reviewed])).toEqual([
      {
        kind: "review",
        id: "PRR_9001",
        reviewId: 9001,
        author: "hubot",
        body: "Please handle the empty case.",
        state: "CHANGES_REQUESTED",
        createdAt: reviewed.submitted_at,
        url: reviewed.html_url,
      },
    ])
  })

  test("a review that was started and not submitted is left out", () => {
    expect(toTimeline([{ ...reviewed, state: "pending", submitted_at: null }])).toEqual([])
  })

  test("merging and closing say who did it", () => {
    expect(toTimeline([merged])).toEqual([
      { kind: "event", id: "ME_1", event: "merged", actor: "minulo", text: "merged this", createdAt: merged.created_at },
    ])
    expect(toTimeline([closed])).toEqual([
      { kind: "event", id: "CE_1", event: "closed", actor: "minulo", text: "closed this", createdAt: closed.created_at },
    ])
  })

  test.each([
    [{ event: "reopened" }, "reopened this"],
    [{ event: "head_ref_force_pushed" }, "force-pushed the branch"],
    [{ event: "ready_for_review" }, "marked this as ready for review"],
    [{ event: "convert_to_draft" }, "marked this as a draft"],
    [{ event: "head_ref_deleted" }, "deleted the branch"],
    [{ event: "head_ref_restored" }, "restored the branch"],
    [{ event: "review_requested", requested_reviewer: user("octocat") }, "requested a review from @octocat"],
    [{ event: "review_requested", requested_team: { name: "Maintainers", slug: "maintainers" } }, "requested a review from Maintainers"],
    [{ event: "review_request_removed", requested_reviewer: user("octocat") }, "removed the review request for @octocat"],
    [{ event: "renamed", rename: { from: "Old title", to: "New title" } }, "changed the title from “Old title” to “New title”"],
    [{ event: "labeled", label: { name: "bug", color: "d73a4a" } }, "added the bug label"],
    [{ event: "unlabeled", label: { name: "bug", color: "d73a4a" } }, "removed the bug label"],
    [{ event: "assigned", assignee: user("octocat") }, "assigned @octocat"],
    [{ event: "assigned", assignee: user("minulo") }, "self-assigned this"],
    [{ event: "unassigned", assignee: user("octocat") }, "unassigned @octocat"],
    [{ event: "auto_merge_enabled" }, "enabled auto-merge"],
    [{ event: "auto_merge_disabled" }, "disabled auto-merge"],
    [{ event: "review_dismissed", dismissed_review: { state: "approved", review_id: 1, dismissal_message: "Stale" } }, "dismissed a review"],
    [{ event: "base_ref_changed" }, "changed the base branch"],
  ])("%j reads as its plain sentence", (raw, text) => {
    const [item] = toTimeline([{ id: 1, node_id: "E_1", actor: user("minulo"), created_at: "2026-11-28T12:00:00Z", ...raw }])
    expect(item).toMatchObject({ kind: "event", actor: "minulo", text })
  })

  test("a mention from another pull request says which one, so it can be opened", () => {
    const raw = {
      event: "cross-referenced",
      actor: user("octocat"),
      created_at: "2026-11-28T12:00:00Z",
      source: {
        type: "issue",
        issue: {
          number: 12,
          title: "Follow-up: remove the fallback",
          html_url: "https://github.com/acme/tools/pull/12",
          pull_request: { url: "https://api.github.com/repos/acme/tools/pulls/12" },
          repository: { full_name: "acme/tools" },
        },
      },
    }
    expect(toTimeline([raw])).toEqual([
      {
        kind: "event",
        id: "cross-referenced:acme/tools#12:2026-11-28T12:00:00Z",
        event: "cross-referenced",
        actor: "octocat",
        text: "mentioned this in",
        createdAt: "2026-11-28T12:00:00Z",
        source: { kind: "pull", repo: "acme/tools", number: 12, title: "Follow-up: remove the fallback" },
      },
    ])
  })

  test("a mention from an issue is told apart from one from a pull request", () => {
    const raw = {
      event: "cross-referenced",
      actor: user("octocat"),
      created_at: "2026-11-28T12:00:00Z",
      source: { type: "issue", issue: { number: 4, title: "Bug", html_url: "https://github.com/acme/app/issues/4", repository: { full_name: "acme/app" } } },
    }
    expect(toTimeline([raw])[0]).toMatchObject({ source: { kind: "issue", repo: "acme/app", number: 4 } })
  })

  test("the close that GitHub records with a merge is not shown on top of the merge", () => {
    expect(toTimeline([merged, closed]).map((item) => item.kind === "event" && item.event)).toEqual(["merged"])
  })

  test("a close on its own is shown", () => {
    const later = { ...closed, created_at: "2026-11-30T09:00:00Z" }
    expect(toTimeline([merged, { ...merged, event: "reopened", node_id: "RE_1" }, later]).map((item) => item.kind === "event" && item.event)).toEqual([
      "merged",
      "reopened",
      "closed",
    ])
  })

  test("events the panel has no words for are left out, and so is anything that is not an event", () => {
    expect(toTimeline([{ event: "subscribed", id: 1, actor: user("x"), created_at: "2026-11-28T12:00:00Z" }, { event: "mentioned" }, null, "text", {}])).toEqual([])
  })

  test("someone whose account is gone shows as ghost", () => {
    expect(toTimeline([{ ...commented, user: null, actor: null }])[0]).toMatchObject({ author: "ghost" })
    expect(toTimeline([{ ...closed, actor: null }])[0]).toMatchObject({ actor: "ghost" })
  })

  test("the order GitHub gave is kept", () => {
    expect(toTimeline([committed, commented, reviewed, merged]).map((item) => item.kind)).toEqual(["commit", "comment", "review", "event"])
  })
})

describe("review comments, for placing them under their review with the code they are about", () => {
  test("each comment's review and code are kept by the comment's id", () => {
    const comments = [
      { id: 71, pull_request_review_id: 9001, diff_hunk: "@@ -1,2 +1,3 @@\n a\n+b" },
      { id: 72, pull_request_review_id: null, diff_hunk: "" },
    ]
    expect(toConversation([reviewed], comments)).toEqual({
      items: toTimeline([reviewed]),
      comments: { "71": { reviewId: 9001, diffHunk: "@@ -1,2 +1,3 @@\n a\n+b" }, "72": {} },
    })
  })
})

describe("a pull request's commits", () => {
  // The shape GitHub returned for a real pull request, trimmed.
  const raw = {
    sha: "34ba6b508ffd477e43fd1ecfb32502d6926cb79e",
    html_url: "https://github.com/acme/app/commit/34ba6b5",
    author: { login: "mona" },
    commit: {
      message: "docs: add the MIT licence file\n\npackage.json already says MIT.",
      author: { name: "Mona", date: "2026-11-29T23:54:22Z" },
      committer: { name: "Mona", date: "2026-11-29T23:54:30Z" },
      verification: { verified: true },
    },
  }

  test("a commit has its first line, the rest of its message, its author's login and whether it is verified", () => {
    expect(toCommits([raw])).toEqual([
      {
        sha: raw.sha,
        message: "docs: add the MIT licence file",
        body: "package.json already says MIT.",
        author: "mona",
        date: "2026-11-29T23:54:30Z",
        url: raw.html_url,
        verified: true,
      },
    ])
  })

  test("an author with no GitHub account shows by the name in the commit", () => {
    expect(toCommits([{ ...raw, author: null }])[0]).toMatchObject({ author: "Mona" })
  })

  test("a one-line message has no body", () => {
    const [commit] = toCommits([{ ...raw, commit: { ...raw.commit, message: "fix: typo" } }])
    expect(commit.body).toBeUndefined()
    expect(commit.message).toBe("fix: typo")
  })
})
