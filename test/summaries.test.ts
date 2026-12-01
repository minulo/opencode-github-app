import { describe, expect, test } from "vitest"
import { PULL_FIELDS, toPull } from "../src/server/github"

const raw = {
  number: 1255,
  title: "feat: add Valkey support and update Synapse to 1.165.0",
  url: "https://github.com/canonical/synapse-operator/pull/1255",
  isDraft: false,
  state: "OPEN" as const,
  updatedAt: "2026-12-01T08:00:00Z",
  additions: 1861,
  deletions: 33,
  headRefName: "valkey",
  baseRefName: "main",
  reviewDecision: "APPROVED" as const,
  author: { login: "minulo" },
  repository: { nameWithOwner: "canonical/synapse-operator" },
  comments: { totalCount: 0 },
  commits: { nodes: [] },
}

describe("a pull request in a list", () => {
  test("is asked of GitHub with its labels", () => {
    expect(PULL_FIELDS).toMatch(/labels\(first: 20\) \{ nodes \{ name color \} \}/)
  })

  test("carries its labels and how many lines it adds and removes", () => {
    const summary = toPull({ ...raw, labels: { nodes: [{ name: "Libraries: Out of sync", color: "d73a4a" }] } })

    expect(summary.labels).toEqual([{ name: "Libraries: Out of sync", color: "d73a4a" }])
    expect([summary.additions, summary.deletions]).toEqual([1861, 33])
  })

  test("without labels in GitHub's answer has none", () => {
    expect(toPull(raw).labels).toEqual([])
  })

  test("is asked of GitHub with the avatars of its author and of the people who committed to its branch", () => {
    expect(PULL_FIELDS).toMatch(/author \{ login avatarUrl\(size: 48\) \}/)
    expect(PULL_FIELDS).toMatch(/contributors: commits\(last: 10\) \{ nodes \{ commit \{ authors\(first: 3\) \{ nodes \{ name avatarUrl\(size: 48\) user \{ login \} \} \} \} \} \}/)
  })

  test("names who worked on its branch: its author, then who committed, newest first, each once", () => {
    const avatar = (name: string) => `https://avatars.githubusercontent.com/${name}`
    const commit = (...authors: Array<{ name: string; login?: string }>) => ({
      commit: { authors: { nodes: authors.map((author) => ({ name: author.name, avatarUrl: avatar(author.login ?? author.name), user: author.login ? { login: author.login } : null })) } },
    })
    const summary = toPull({
      ...raw,
      author: { login: "renovate", avatarUrl: avatar("renovate") },
      contributors: {
        nodes: [
          commit({ name: "Renovate Bot", login: "renovate[bot]" }),
          commit({ name: "Minh", login: "minulo" }, { name: "Claude Opus 5.5" }),
          commit({ name: "Weii Wang", login: "weiiwang01" }),
        ],
      },
    })

    expect(summary.contributors).toEqual([
      { login: "renovate", name: "renovate", avatar: avatar("renovate") },
      { login: "weiiwang01", name: "weiiwang01", avatar: avatar("weiiwang01") },
      { login: "minulo", name: "minulo", avatar: avatar("minulo") },
      { name: "Claude Opus 5.5", avatar: avatar("Claude Opus 5.5") },
    ])
  })

  test("without commits in GitHub's answer names its author alone", () => {
    expect(toPull(raw).contributors).toEqual([{ login: "minulo", name: "minulo" }])
  })
})
