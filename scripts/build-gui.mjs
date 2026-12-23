import { pathToFileURL } from "node:url"
import { build, context } from "esbuild"

/**
 * Bundles the desktop panel into gui/init.js, beside its manifest. OpenCode runs it in an engine of its own, without a
 * page or Node, which provides `@opencode/plugin` and `@opencode/ui` and takes CommonJS up to ES2021.
 */
export const options = {
  entryPoints: ["src/gui/init.ts"],
  outfile: "gui/init.js",
  bundle: true,
  format: /** @type {const} */ ("cjs"),
  target: "es2021",
  charset: /** @type {const} */ ("utf8"),
  // `const plugin = require("@opencode/plugin")` as it is, which the host resolves.
  external: ["@opencode/plugin", "@opencode/ui"],
  logLevel: /** @type {const} */ ("info"),
}

// The tests import the options, to run the panel as it is shipped.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--watch")) await (await context(options)).watch()
  else await build(options)
}
