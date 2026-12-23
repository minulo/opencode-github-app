/** `ink` mixed with `page` as far as it still has the contrast `ratio` on it. Both are `#RRGGBB` or `#RRGGBBAA`. */
export function soften(ink: string, page: string, ratio: number): `#${string}` {
  const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
  const light = (rgb: number[]) => {
    const [red, green, blue] = rgb.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }
  const [from, to] = [channels(ink), channels(page)]
  const behind = light(to)
  let color = from
  for (let step = 1; step <= 50; step++) {
    const next = from.map((value, index) => Math.round(value + ((to[index] - value) * step) / 50))
    const [low, high] = [behind, light(next)].sort((a, b) => a - b)
    if ((high + 0.05) / (low + 0.05) < ratio) break
    color = next
  }
  return `#${color.map((value) => value.toString(16).padStart(2, "0")).join("").toUpperCase()}`
}
