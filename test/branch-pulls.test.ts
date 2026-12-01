import { describe, expect, test } from "vitest"
import { branchPullsQuery, toBranchPulls } from "../src/server/github"

const node = (number: number, fields: Record<string, unknown> = {}) => ({
  number,
  title: `Pull ${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  state: "OPEN",
  isDraft: false,
  author: { login: "mona" },
  headRepositoryOwner: { login: "acme" },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
  ...fields,
})

describe("the pull request of each session's branch", () => {
  test("one query asks for every branch, grouped by repository, with the names as variables", () => {
    const { query, variables } = branchPullsQuery([
      { repo: "acme/app", branch: "retry-upload" },
      { repo: "acme/app", branch: "fix-docs" },
      { repo: "acme/site", branch: "new-theme" },
      { repo: "acme/app", branch: "retry-upload" },
    ])

    expect(variables).toEqual({ o0: "acme", n0: "app", h0_0: "retry-upload", h0_1: "fix-docs", o1: "acme", n1: "site", h1_0: "new-theme" })
    expect(query).toContain("r0: repository(owner: $o0, name: $n0)")
    expect(query).toContain("b0_1: pullRequests(headRefName: $h0_1")
    expect(query).toContain("r1: repository(owner: $o1, name: $n1)")
    expect(query).toContain("viewer { login }")
    expect(query.match(/pullRequests\(/g)).toHaveLength(3)
  })

  test("each branch gets its newest pull request, in any state, with its checks", () => {
    const heads = [
      { repo: "acme/app", branch: "retry-upload" },
      { repo: "acme/app", branch: "fix-docs" },
    ]
    const data = {
      viewer: { login: "mona" },
      r0: {
        b0_0: { nodes: [node(12)] },
        b0_1: { nodes: [node(9, { state: "MERGED", commits: { nodes: [{ commit: { statusCheckRollup: null } }] } })] },
      },
    }

    expect(toBranchPulls(data, heads)).toEqual({
      "acme/app\nretry-upload": { repo: "acme/app", number: 12, title: "Pull 12", url: "https://github.com/acme/app/pull/12", state: "OPEN", isDraft: false, checks: "success" },
      "acme/app\nfix-docs": { repo: "acme/app", number: 9, title: "Pull 9", url: "https://github.com/acme/app/pull/9", state: "MERGED", isDraft: false, checks: "none" },
    })
  })

  test("a pull request from your own fork or the repository wins over a stranger's fork with the same branch name", () => {
    const heads = [{ repo: "acme/app", branch: "fix-docs" }]
    const data = {
      viewer: { login: "mona" },
      r0: {
        b0_0: {
          nodes: [
            node(31, { author: { login: "stranger" }, headRepositoryOwner: { login: "stranger" } }),
            node(30, { headRepositoryOwner: { login: "mona" } }),
          ],
        },
      },
    }

    expect(toBranchPulls(data, heads)["acme/app\nfix-docs"]?.number).toBe(30)
  })

  test("a branch without a pull request, or a repository GitHub can't find, has no entry", () => {
    const heads = [
      { repo: "acme/app", branch: "spike" },
      { repo: "gone/repo", branch: "main-work" },
    ]
    const data = { viewer: { login: "mona" }, r0: { b0_0: { nodes: [] } }, r1: null }

    expect(toBranchPulls(data, heads)).toEqual({})
  })
})
