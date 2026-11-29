import { describe, expect, test } from "vitest"
import { chooseCheckout, rankCheckouts } from "../src/server/checkouts"

describe("rankCheckouts", () => {
  test("a copy parked in a to-delete folder comes after the working checkout", () => {
    expect(
      rankCheckouts(["/Users/m/Code/_to_delete/indico-operator", "/Users/m/Code/Work/Canonical/indico-operator"]),
    ).toEqual(["/Users/m/Code/Work/Canonical/indico-operator", "/Users/m/Code/_to_delete/indico-operator"])
  })

  test.each([
    ["/home/m/code/to-delete/app"],
    ["/home/m/code/Archive/app"],
    ["/home/m/code/old/app"],
    ["/home/m/backups/2026-11-29/app"],
    ["/home/m/.Trash/app"],
    ["/home/m/code/tmp/app"],
  ])("%s counts as parked", (parked) => {
    expect(rankCheckouts([parked, "/home/m/code/app"])).toEqual(["/home/m/code/app", parked])
  })

  test("a folder that merely contains one of those words is a working checkout", () => {
    expect(rankCheckouts(["/home/m/code/archiver/app", "/home/m/code/zz/app"])).toEqual([
      "/home/m/code/archiver/app",
      "/home/m/code/zz/app",
    ])
  })

  test("folders above the search root don't count, so a root under /tmp still tells its checkouts apart", () => {
    expect(rankCheckouts(["/tmp/x/_to_delete/app", "/tmp/x/Work/app"], ["/tmp/x"])).toEqual([
      "/tmp/x/Work/app",
      "/tmp/x/_to_delete/app",
    ])
  })

  test("a repository whose own folder has one of those names is a working checkout", () => {
    expect(rankCheckouts(["/home/m/code/_to_delete/app", "/home/m/code/archive"], ["/home/m/code"])).toEqual([
      "/home/m/code/archive",
      "/home/m/code/_to_delete/app",
    ])
  })

  test("the search root is matched on whole folders, not on a shared prefix of the name", () => {
    expect(rankCheckouts(["/srv/code-old/tmp/app", "/srv/code-old/app"], ["/srv/code"])).toEqual([
      "/srv/code-old/app",
      "/srv/code-old/tmp/app",
    ])
  })

  test("checkouts of the same kind keep the order they were found in", () => {
    expect(rankCheckouts(["/home/m/src/b/app", "/home/m/src/a/app"])).toEqual(["/home/m/src/b/app", "/home/m/src/a/app"])
  })
})

describe("chooseCheckout", () => {
  const working = "/Users/m/Code/Work/rockcraft"
  const parked = "/Users/m/Code/_to_delete/canonical_rockcraft"

  test("the checkout used before wins over other working checkouts", () => {
    expect(chooseCheckout(["/Users/m/Code/Personal/rockcraft", working], working)).toBe(working)
  })

  test("a parked checkout that was used before gives way to a working one", () => {
    expect(chooseCheckout([parked, working], parked)).toBe(working)
  })

  test("the search roots decide what is parked when choosing, too", () => {
    expect(chooseCheckout(["/tmp/x/_to_delete/app", "/tmp/x/Work/app"], "/tmp/x/_to_delete/app", ["/tmp/x"])).toBe("/tmp/x/Work/app")
  })

  test("a parked checkout is still used when it is the only one", () => {
    expect(chooseCheckout([parked], undefined)).toBe(parked)
  })

  test("a checkout used before counts even when the scan did not find it", () => {
    expect(chooseCheckout([], "/Volumes/work/rockcraft")).toBe("/Volumes/work/rockcraft")
  })

  test("nothing is chosen when the repository isn't cloned", () => {
    expect(chooseCheckout([], undefined)).toBeUndefined()
  })
})
