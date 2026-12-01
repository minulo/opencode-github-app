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

/**
 * What the panel keeps for as long as its window is open: where it is, and what is being written. OpenCode sets the
 * panel up again from time to time, and whenever the plugin's files change; this is what is still there afterwards.
 */
export function kept(key: string) {
  try {
    return sessionStorage.getItem(key) ?? undefined
  } catch {
    return undefined
  }
}

/** Keeps `value` under `key`; nothing, or an empty text, forgets it. */
export function keep(key: string, value: string | undefined) {
  try {
    if (value) sessionStorage.setItem(key, value)
    else sessionStorage.removeItem(key)
  } catch {}
}

/** A list `keep` wrote as JSON, with only the entries `valid` accepts. Anything else reads as an empty list. */
export function keptList<T>(key: string, valid: (entry: unknown) => entry is T): T[] {
  try {
    const raw: unknown = JSON.parse(kept(key) ?? "[]")
    return Array.isArray(raw) ? raw.filter(valid) : []
  } catch {
    return []
  }
}
