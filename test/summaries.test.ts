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
})
