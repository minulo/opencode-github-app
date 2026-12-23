import { expect, test } from "vitest"
import { relativeTime } from "../src/shared/format"

test("how long ago something was, in the fewest letters, and its date once it is a month old", () => {
  const now = new Date(2026, 11, 23, 12).getTime()
  const ago = (seconds: number) => relativeTime(now - seconds * 1000, now)

  expect([ago(5), ago(600), ago(7_200), ago(3 * 86_400)]).toEqual(["now", "10m", "2h", "3d"])
  expect(relativeTime(new Date(2026, 8, 3).getTime(), now)).toBe("Sep 3")
})
