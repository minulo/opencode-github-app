/** A choice the panel remembers between windows and restarts. Storage can be unavailable, so it never throws. */
export function remembered(key: string) {
  try {
    return localStorage.getItem(key) ?? undefined
  } catch {
    return undefined
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {}
}
