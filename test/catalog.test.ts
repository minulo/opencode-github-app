import { describe, expect, test } from "vitest"
import { buildCatalog } from "../src/server/catalog"
import type { RepoEntry } from "../src/shared/types"

function repo(name: string, fields: Partial<RepoEntry> = {}): RepoEntry {
  return {
    repo: name,
    url: `https://github.com/${name}`,
    isPrivate: false,
    isFork: false,
    isArchived: false,
    sources: ["contributed"],
    pinned: false,
    sessions: 0,
    ...fields,
  }
}

const nothing = {
  remote: [] as RepoEntry[],
  lookups: [] as Array<{ requested: string; entry: RepoEntry }>,
  local: new Map<string, string>(),
  branches: new Map<string, string | undefined>(),
  pinned: [] as string[],
  linked: [] as string[],
}

describe("buildCatalog", () => {
  test("a checkout whose remote still uses a repository's old name is listed once, under the current name", () => {
    const catalog = buildCatalog({
      ...nothing,
      local: new Map([["old-owner/odysseus", "/Users/m/Code/odysseus"]]),
      branches: new Map([["old-owner/odysseus", "main"]]),
      lookups: [{ requested: "old-owner/odysseus", entry: repo("new-owner/odysseus", { sources: ["local"], description: "A voyage" }) }],
    })

    expect(catalog).toEqual([
      repo("new-owner/odysseus", {
        sources: ["local"],
        description: "A voyage",
        local: { directory: "/Users/m/Code/odysseus", branch: "main" },
      }),
    ])
  })

  test("a repository you contribute to and have cloned is one row with both sources", () => {
    const catalog = buildCatalog({
      ...nothing,
      remote: [repo("canonical/rockcraft")],
      local: new Map([["canonical/rockcraft", "/Users/m/Code/rockcraft"]]),
      branches: new Map([["canonical/rockcraft", "fix/docs"]]),
    })

    expect(catalog).toEqual([
      repo("canonical/rockcraft", {
        sources: ["contributed", "local"],
        local: { directory: "/Users/m/Code/rockcraft", branch: "fix/docs" },
      }),
    ])
  })

  test("a checkout GitHub returns nothing for is still listed, from what the checkout says", () => {
    const catalog = buildCatalog({ ...nothing, local: new Map([["gone/project", "/Users/m/Code/project"]]) })

    expect(catalog).toEqual([
      repo("gone/project", { sources: ["local"], local: { directory: "/Users/m/Code/project", branch: undefined } }),
    ])
  })

  test("pinned repositories come first, then cloned ones, then the most recently pushed", () => {
    const catalog = buildCatalog({
      ...nothing,
      remote: [
        repo("a/stale", { pushedAt: "2026-01-01T00:00:00Z" }),
        repo("a/fresh", { pushedAt: "2026-11-01T00:00:00Z" }),
        repo("a/cloned", { pushedAt: "2025-01-01T00:00:00Z" }),
        repo("a/pinned", { pushedAt: "2024-01-01T00:00:00Z" }),
      ],
      local: new Map([["a/cloned", "/src/cloned"]]),
      pinned: ["a/pinned"],
    })

    expect(catalog.map((entry) => entry.repo)).toEqual(["a/pinned", "a/cloned", "a/fresh", "a/stale"])
    expect(catalog[0].pinned).toBe(true)
    expect(catalog[1].pinned).toBe(false)
  })

  test("each repository counts the sessions linked to its issues and pull requests", () => {
    const catalog = buildCatalog({
      ...nothing,
      remote: [repo("a/one"), repo("a/two")],
      linked: ["a/one", "a/one", "a/unknown"],
    })

    expect(catalog.map((entry) => [entry.repo, entry.sessions])).toEqual([
      ["a/one", 2],
      ["a/two", 0],
    ])
  })

  test("the same repository listed as yours and as contributed-to stays one row", () => {
    const catalog = buildCatalog({
      ...nothing,
      remote: [repo("m/tool", { sources: ["owned"] }), repo("m/tool", { sources: ["contributed"] })],
    })

    expect(catalog).toEqual([repo("m/tool", { sources: ["owned", "contributed"] })])
  })
})
