import { spawnSync } from "node:child_process"
import { appendFileSync, readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

/**
 * @typedef {object} Release
 * @property {string} name The package's name.
 * @property {string} version The version in package.json.
 * @property {string} tag The release's tag, such as v0.3.0.
 * @property {string} token An npm access token, or "" when the repository has none.
 * @property {boolean} trusted npm trusts this workflow as a publisher.
 * @property {(args: readonly string[]) => boolean} run Runs `npm` with these arguments, and says whether it succeeded.
 */

/**
 * Puts a release on npm, as far as npm lets a workflow go.
 *
 * npm takes a direct publish from CI only from a trusted publisher that is allowed to publish, or with a token that
 * may skip two-factor authentication. From anyone else it takes a staged publish, which needs neither: the package
 * waits on npm until a maintainer approves it with two-factor authentication, and is public from then on. So a
 * publish that npm refuses is staged instead, and the summary says how to approve it.
 *
 * @param {Release} release
 * @returns {{ outcome: "present" | "untrusted" | "published" | "staged", summary: string[], warning?: string }}
 */
export function publish(release) {
  const { name, version, tag, run } = release
  const spec = `${name}@${version}`
  const onNpm = () => run(["view", spec, "version"])

  if (onNpm()) return { outcome: "present", summary: [`${spec} is already on npm.`] }
  if (!release.token && !release.trusted)
    return {
      outcome: "untrusted",
      summary: [
        "Not published to npm: npm doesn't trust this workflow yet.",
        "Set up trusted publishing for release.yml on npmjs.com and set the repository variable",
        "NPM_TRUSTED_PUBLISHING to true, or save an npm access token as the repository secret NPM_TOKEN.",
        `Then run this workflow from the Actions tab with the tag ${tag}.`,
      ],
      warning: "Not published to npm: no NPM_TOKEN secret and trusted publishing isn't turned on.",
    }

  const published = { outcome: /** @type {const} */ ("published"), summary: [`Published ${spec} to npm.`] }
  if (run(["publish", "--provenance", "--access", "public"])) return published
  // A publish that npm refused leaves nothing behind. One that failed after npm took the version is still a publish.
  if (onNpm()) return published

  if (!run(["stage", "publish", "--provenance", "--access", "public"]))
    throw new Error(`npm took neither a publish nor a staged publish of ${spec}. The log above says why.`)
  return {
    outcome: "staged",
    summary: [
      `Staged ${spec} on npm. It is not published yet: npm didn't take a direct publish from this workflow.`,
      "Approve it under Staged Packages in your npm account's settings, or find its id with `npm stage list` and",
      "run `npm stage approve <stage-id>`. Either asks for two-factor authentication, and the version is public",
      "as soon as it is approved.",
    ],
    warning: `${spec} is staged on npm and waits for a maintainer's approval.`,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { name, version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
  try {
    const result = publish({
      name,
      version,
      tag: process.env.TAG ?? `v${version}`,
      token: process.env.NODE_AUTH_TOKEN ?? "",
      trusted: process.env.TRUSTED === "true",
      // `npm view` of a version that isn't there fails, which is an answer and not an error worth printing.
      run: (args) => spawnSync("npm", args, { stdio: args[0] === "view" ? "ignore" : "inherit" }).status === 0,
    })
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${result.summary.join("\n")}\n`)
    console.log(result.summary.join("\n"))
    if (result.warning) console.log(`::warning::${result.warning}`)
  } catch (error) {
    console.log(`::error::${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
