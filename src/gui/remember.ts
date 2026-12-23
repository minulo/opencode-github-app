import { services } from "./kit"

type Prefs = {
  /** The groups of the session list that are folded, by id. */
  collapsed: string[]
  /** Choices the panel remembers between windows and restarts. */
  choices: Record<string, string>
  /** How wide the session list beside the page is, in points. */
  listWidth?: number
}

const NO_PREFS: Prefs = { collapsed: [], choices: {} }

const store = () => services().Store.Value<Prefs>("prefs", NO_PREFS)

/** What is stored may be from another version of the plugin, so each part is checked before it is used. */
export function prefs(): Prefs {
  const value = store().Get() as Partial<Prefs> | null | undefined
  return {
    collapsed: Array.isArray(value?.collapsed) ? value.collapsed.filter((entry) => typeof entry === "string") : [],
    choices: value?.choices && typeof value.choices === "object" ? value.choices : {},
    ...(typeof value?.listWidth === "number" ? { listWidth: value.listWidth } : {}),
  }
}

export function setPrefs(patch: Partial<Prefs>) {
  store().Set({ ...prefs(), ...patch })
}

export function onPrefs(run: () => void) {
  store().Changed.Connect(run)
}

export function remembered(key: string): string | undefined {
  const value = prefs().choices[key]
  return typeof value === "string" ? value : undefined
}

export function remember(key: string, value: string) {
  setPrefs({ choices: { ...prefs().choices, [key]: value } })
}

/**
 * What the panel keeps until OpenCode is closed: where it is, and what is being written. OpenCode sets the panel up
 * again whenever the plugin's files change; this is what is still there afterwards.
 */
const window = () => services().Store.Memory<Record<string, string>>("kept", {})

export function kept(key: string): string | undefined {
  const value = window().Get()?.[key]
  return typeof value === "string" ? value : undefined
}

/** Keeps `value` under `key`; nothing, or an empty text, forgets it. */
export function keep(key: string, value: string | undefined) {
  const all = { ...(window().Get() ?? {}) }
  if ((all[key] ?? "") === (value ?? "")) return
  if (value) all[key] = value
  else delete all[key]
  window().Set(all)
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
