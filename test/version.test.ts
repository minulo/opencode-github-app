import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

test("the desktop panel's manifest and the npm package have the same version", () => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string }

  expect(readFileSync("gui/plugin.toml", "utf8")).toContain(`\nversion = "${version}"\n`)
})
