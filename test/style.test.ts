import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"

const css = readFileSync(new URL("../src/gui/style.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector!.trim(), body: body! }))

/** What a pointer can click but which answers through something else: the row, the box it ticks, or its underline. */
const ANSWERS_ELSEWHERE = new Set([".gha-toggle-text", ".gha-radio", ".gha-add-check", ".gha-link", ".gha-diff-comment"])
/** The name fills its header, and the header shows the press for it. */
const parts = rules
  .filter((rule) => rule.body.includes("cursor: pointer"))
  .flatMap((rule) => rule.selector.split(",").map((selector) => selector.trim()))
  .filter((selector) => !ANSWERS_ELSEWHERE.has(selector))
const selectors = (part: string) => rules.filter((rule) => rule.body.includes(part)).map((rule) => rule.selector).join("\n")

describe("everything you can click answers", () => {
  test("the stylesheet still has parts to check", () => expect(parts.length).toBeGreaterThan(10))

  test.each(parts)("%s shows a press", (part) => {
    expect(selectors("--gha-wash: var(--gha-press)")).toMatch(new RegExp(`${part.replaceAll(".", "\\.")}(?![\\w-])[^,]*:active`))
  })

  test.each(parts)("%s shows where the keyboard is", (part) => {
    expect(selectors("outline: 2px solid var(--gha-focus)")).toContain(`${part}:focus-visible`)
  })
})
