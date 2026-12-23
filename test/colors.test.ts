import { expect, test } from "vitest"
import { soften } from "../src/shared/colors"

test("text is softened towards a dark page or a light one, as far as the contrast allows", () => {
  // Checked against the contrast ratio of WCAG 2: 4.7 or just above.
  expect(soften("#A0A0A0FF", "#161616FF", 4.7)).toBe("#828282")
  expect(soften("#5C5C5C", "#FFFFFF", 4.7)).toBe("#737373")
})

test("text that is already softer than that stays as it is", () => {
  expect(soften("#555555", "#161616", 4.7)).toBe("#555555")
})
