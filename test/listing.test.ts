import { describe, expect, test } from "vitest"
import { relist, relistAll } from "../src/server/listing"

describe("adding a repository to the list and removing it", () => {
  test("adding puts it in the list once and takes it off the removed ones", () => {
    expect(relist({ pinned: ["a/one"], removed: ["a/two"] }, "a/two", true)).toEqual({ pinned: ["a/one", "a/two"], removed: [] })
    expect(relist({ pinned: ["a/one"], removed: [] }, "a/one", true)).toEqual({ pinned: ["a/one"], removed: [] })
  })

  test("removing takes it out of the list and remembers it, so its sessions stay hidden", () => {
    expect(relist({ pinned: ["a/one", "a/two"], removed: [] }, "a/one", false)).toEqual({ pinned: ["a/two"], removed: ["a/one"] })
    expect(relist({ pinned: [], removed: ["a/one"] }, "a/one", false)).toEqual({ pinned: [], removed: ["a/one"] })
  })

  test("several at once join the list in the order given, and one already there keeps its place", () => {
    expect(relistAll({ pinned: ["a/one", "a/four"], removed: ["a/three"] }, ["a/two", "a/three", "a/one"], true)).toEqual({
      pinned: ["a/one", "a/four", "a/two", "a/three"],
      removed: [],
    })
  })

  test("several at once leave the list together", () => {
    expect(relistAll({ pinned: ["a/one", "a/two", "a/four"], removed: [] }, ["a/one", "a/two"], false)).toEqual({ pinned: ["a/four"], removed: ["a/one", "a/two"] })
  })
})
