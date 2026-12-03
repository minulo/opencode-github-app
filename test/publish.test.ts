import { describe, expect, test } from "vitest"
import { publish } from "../scripts/publish.mjs"

/**
 * npm as the release sees it. `onNpm` says whether the version is there each time it is asked, in order; `takes` says
 * which of a direct publish and a staged one npm accepts. Every command is recorded.
 */
function npm(options: { onNpm?: boolean[]; takes?: Array<"publish" | "stage"> } = {}) {
  const seen = [...(options.onNpm ?? [])]
  const calls: string[] = []
  const run = (args: readonly string[]) => {
    calls.push(args.join(" "))
    if (args[0] === "view") return seen.shift() ?? false
    if (args[0] === "publish") return options.takes?.includes("publish") ?? false
    if (args[0] === "stage") return options.takes?.includes("stage") ?? false
    throw new Error(`Unexpected: npm ${args.join(" ")}`)
  }
  return { run, calls }
}

const release = { name: "opencode-github-app", version: "0.3.0", tag: "v0.3.0" }

describe("publishing a release to npm", () => {
  test("a version that is already on npm is left alone", () => {
    const { run, calls } = npm({ onNpm: [true], takes: ["publish", "stage"] })

    const result = publish({ ...release, token: "npm_x", trusted: false, run })

    expect(result.outcome).toBe("present")
    expect(result.summary.join("\n")).toContain("opencode-github-app@0.3.0 is already on npm.")
    expect(calls).toEqual(["view opencode-github-app@0.3.0 version"])
  })

  test("without a token and without trusted publishing nothing is tried, and the summary says what to set up", () => {
    const { run, calls } = npm({ takes: ["publish", "stage"] })

    const result = publish({ ...release, token: "", trusted: false, run })

    expect(result.outcome).toBe("untrusted")
    expect(result.summary.join("\n")).toContain("NPM_TOKEN")
    expect(result.summary.join("\n")).toContain("NPM_TRUSTED_PUBLISHING")
    expect(result.summary.join("\n")).toContain("with the tag v0.3.0")
    expect(result.warning).toBe("Not published to npm: no NPM_TOKEN secret and trusted publishing isn't turned on.")
    expect(calls).toEqual(["view opencode-github-app@0.3.0 version"])
  })

  test("a direct publish that npm takes is the whole job, with a token or with trusted publishing alone", () => {
    for (const access of [{ token: "npm_x", trusted: false }, { token: "", trusted: true }]) {
      const { run, calls } = npm({ takes: ["publish", "stage"] })

      const result = publish({ ...release, ...access, run })

      expect(result.outcome).toBe("published")
      expect(result.summary).toEqual(["Published opencode-github-app@0.3.0 to npm."])
      expect(result.warning).toBeUndefined()
      expect(calls).toEqual(["view opencode-github-app@0.3.0 version", "publish --provenance --access public"])
    }
  })

  test("when npm refuses a direct publish, the package is staged, and the summary says how to approve it", () => {
    // A token that can't skip two-factor authentication, or a trusted publisher allowed to stage only.
    const { run, calls } = npm({ takes: ["stage"] })

    const result = publish({ ...release, token: "npm_x", trusted: false, run })

    expect(result.outcome).toBe("staged")
    expect(calls).toEqual([
      "view opencode-github-app@0.3.0 version",
      "publish --provenance --access public",
      "view opencode-github-app@0.3.0 version",
      "stage publish --provenance --access public",
    ])
    expect(result.summary.join("\n")).toContain("Staged opencode-github-app@0.3.0 on npm. It is not published yet")
    expect(result.summary.join("\n")).toContain("Staged Packages")
    expect(result.summary.join("\n")).toContain("npm stage approve")
    expect(result.warning).toBe("opencode-github-app@0.3.0 is staged on npm and waits for a maintainer's approval.")
  })

  test("a publish that failed after npm took the version still counts, and nothing is staged", () => {
    const { run, calls } = npm({ onNpm: [false, true], takes: ["stage"] })

    const result = publish({ ...release, token: "npm_x", trusted: false, run })

    expect(result.outcome).toBe("published")
    expect(calls).not.toContain("stage publish --provenance --access public")
  })

  test("when npm takes neither a publish nor a staged one, the release fails and says so", () => {
    const { run } = npm({ takes: [] })

    expect(() => publish({ ...release, token: "npm_x", trusted: false, run })).toThrow(
      "npm took neither a publish nor a staged publish of opencode-github-app@0.3.0.",
    )
  })
})
