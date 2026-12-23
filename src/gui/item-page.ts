import ui from "@opencode/ui"
import { errorMessage } from "../shared/errors"
import type { Item, ItemRef } from "../shared/types"
import { itemKey } from "../shared/types"
import { relativeTime } from "../shared/format"
import { load, local, mounted, services, type Loaded } from "./kit"
import { button, facts, GUTTER, iconButton, loading, menuButton, muted, name, problem, rich, type Child, type Entry, type Meaning, meaning } from "./parts"
import { itemMark } from "./work"
import { useState } from "./state"

/** What a pull request's page and an issue's page have in common: how they load, and the top of the page. */
export type Page<T> = {
  /** Starts the name of everything on the page. */
  at: string
  read: Loaded<T>
  /** What the page reads again when: it came on screen, Refresh, or a change on GitHub. Nothing before the first. */
  version: string | undefined
  refresh: () => void
}

/** Loads a page. One you come back to shows what it showed, while it loads again. */
export function itemPage<T extends Item>(kind: "pull" | "issue", ref: ItemRef, tabId: string, read: () => Promise<T>): Page<T> {
  const state = useState()
  const key = itemKey(ref)
  const at = `${kind}:${key}:`
  const [round, setRound] = local(`${at}round`, 0)
  const refresh = () => void setRound((value) => value + 1)
  mounted(at, refresh)
  const version = round() ? `${state.versions.get(key) ?? 0}|${round()}` : undefined
  return {
    at,
    version,
    refresh,
    read: load(`${at}item`, version, async () => {
      const value = await read()
      state.titles.set(tabId, `#${value.number} ${value.title}`)
      return value
    }),
  }
}

/** What stands in for a page that has not loaded: the title its list row had, when there was one, or why it can't. */
export function opening(at: string, ref: ItemRef, error: unknown, refresh: () => void): UiNode {
  const known = useState().titleOf(ref)
  return ui.col({ key: at, w: "full", grow: 1, minH: 0 }, [
    // The title is where the page will have it, beside the place for its mark, so it stays put when the page comes.
    known && ui.row({ px: GUTTER, pt: 4, gap: 8, align: "start", w: "full" }, [ui.box({ w: 16, h: 24, shrink: false }, []), heading(known, ref.number)]),
    error ? problem(at, `Couldn't load ${itemKey(ref)}.`, errorMessage(error), refresh) : loading(),
  ])
}

const heading = (title: string, number: number) =>
  rich([{ text: title, color: "text-strong", weight: "medium" }, { text: ` #${number}` }], { size: 16, lineHeight: 24, grow: 1, minW: 0, shrink: true, selectable: true })

const STATE_MEANING: Record<string, Meaning> = { Open: "success", Merged: "merged", Closed: "danger", Draft: "muted" }

export type HeaderProps = {
  at: string
  item: Item
  busy: boolean
  refresh: () => void
  menu: () => Entry[]
  /** What the author did: "opened this issue". */
  did: UiRichItem[]
  /** What follows on that line, before when it was updated. */
  more?: UiRichItem[]
  facts?: Child[]
  actions: Child[]
}

/** The top of a page: what it is, its title and state, and what to do next. */
export function header({ at, item, busy, refresh, menu, did, more = [], facts: known = [], actions }: HeaderProps): UiNode {
  const word = item.state === "MERGED" ? "Merged" : item.state === "CLOSED" ? "Closed" : item.kind === "pull" && item.isDraft ? "Draft" : "Open"
  // A closed issue is done, not dropped, and has the colour of a merged pull request.
  const tone = item.kind === "issue" && word === "Closed" ? "merged" : STATE_MEANING[word]
  const buttons = actions.filter(Boolean)
  return ui.col({ px: GUTTER, pt: 4, pb: 12, gap: 6, w: "full", shrink: false }, [
    ui.row({ gap: 8, align: "start", w: "full" }, [
      ui.box({ h: 24, center: true, shrink: false }, [itemMark(item)]),
      heading(item.title, item.number),
      iconButton("refresh", "Refresh", { key: `${at}refresh`, busy, onPress: refresh }),
      menuButton(`${at}menu`, "More actions", menu),
    ]),
    facts([
      rich([{ text: word, weight: "medium", color: meaning(tone) }, "  ", name(item.author), " ", ...did, ...more, { text: ` · updated ${relativeTime(item.updatedAt)}`, color: "text-weaker" }], { minW: 0, shrink: true }),
      ...known,
    ], { align: "start" }),
    buttons.length > 0 && ui.row({ gap: 8, pt: 4, wrap: true, w: "full" }, buttons),
  ])
}

/** The last entries of a page's menu: the page on GitHub, its address, and a tab of its own. */
export function links(url: string, popOut?: () => void): Entry[] {
  const { System } = services()
  return [
    { label: "Open on GitHub", icon: "square-arrow-top-right", run: () => System.OpenExternal(url) },
    { label: "Copy link", icon: "copy", run: () => System.CopyText(url) },
    ...(popOut ? [{ label: "Open in a tab of its own", icon: "open-file" as const, run: popOut }] : []),
  ]
}

/** The button to the session working on an item, or nothing when it has none. */
export function goToSession(at: string, sessionID: string | undefined): Child {
  return !!sessionID && button("Go to session", { key: `${at}session`, icon: "window-cursor", onPress: () => useState().openSession(sessionID) })
}

/** What is known of an item, one line each: its name on the left, and what it is. */
export function knownFacts(entries: ReadonlyArray<[label: string, value: Child[]] | undefined | false>): Child {
  const shown = entries.filter((entry): entry is [string, Child[]] => !!entry)
  if (!shown.length) return undefined
  return ui.col({ gap: 6, w: "full" }, shown.map(([label, value]) =>
    ui.row({ gap: 12, align: "start", w: "full" }, [ui.box({ w: 72, shrink: false }, [muted(label, { color: "text-weaker" })]), facts(value, { grow: 1, shrink: true })]),
  ))
}

/** Says that something the user asked for did not work. */
export const fail = (title: string, cause: unknown) => services().Toast.Show({ variant: "error", title, description: errorMessage(cause) })

export type Discussion = {
  comment: (body: string) => Promise<boolean>
  toggle: (body: string) => Promise<boolean>
  busy: () => "comment" | "state" | undefined
}

/** Commenting on an item, and closing or reopening it, after posting what was typed, as GitHub's "Close with comment" does. */
export function discussion(at: string, ref: ItemRef, refresh: () => void, change: () => Promise<void>): Discussion {
  const state = useState()
  const [busy, setBusy] = local<"comment" | "state" | undefined>(`${at}busy`, undefined)
  const run = async (what: "comment" | "state", action: () => Promise<unknown>) => {
    setBusy(what)
    try {
      await action()
      return true
    } catch (cause) {
      fail("Couldn't comment", cause)
      return false
    } finally {
      setBusy(undefined)
    }
  }
  const post = (body: string) => state.gh().comment({ repo: ref.repo, number: ref.number, body })
  return {
    busy,
    comment: (body) =>
      run("comment", async () => {
        await post(body)
        refresh()
      }),
    toggle: (body) =>
      run("state", async () => {
        if (body) await post(body)
        await change()
      }),
  }
}
