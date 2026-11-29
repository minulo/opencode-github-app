/** @jsxImportSource @opentui/solid */
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import type { ScrollBoxRenderable } from "@opentui/core"
import { usePlugin } from "@opencode/plugin/tui"
import { errorMessage } from "../rpc"
import type { Inbox, Item, RepoOverview } from "../shared/types"
import { itemKey } from "../shared/types"
import { checkGlyph, matches, relativeTime, repoName, reviewLabel } from "../shared/format"
import { gh, goToSession, openUrl, startSession } from "./api"

type Row = { section: string; item: Item }

export function WorkPage(props: { from?: string; directory?: string }) {
  const context = usePlugin()
  const theme = context.theme
  const [inbox, setInbox] = createSignal<Inbox>()
  const [repo, setRepo] = createSignal<RepoOverview>()
  const [error, setError] = createSignal<string>()
  const [loading, setLoading] = createSignal(false)
  const [filter, setFilter] = createSignal("")
  const [selected, setSelected] = createSignal(0)
  let scroll: ScrollBoxRenderable | undefined

  const load = async (refresh = false) => {
    setLoading(true)
    try {
      const [value, overview] = await Promise.all([
        gh(context).inbox({ refresh }),
        props.directory ? gh(context).repository({ directory: props.directory, refresh }).catch(() => undefined) : undefined,
      ])
      setInbox(value)
      setRepo(overview)
      setError(undefined)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setLoading(false)
    }
  }

  onMount(() => void load())
  const off = gh(context).events.on("changed", (event) => {
    if (event.data.scope === "inbox" || event.data.scope === "pull") void load()
  })
  onCleanup(off)

  const rows = createMemo<Row[]>(() => {
    const value = inbox()
    if (!value) return []
    const seen = new Set<string>()
    const section = (name: string, items: readonly Item[]) =>
      items
        .filter((item) => matches(item, filter()) && !seen.has(itemKey(item)) && seen.add(itemKey(item)))
        .map((item) => ({ section: name, item }))
    return [
      ...section("Review requests", value.reviewRequests),
      ...section("Your pull requests", value.pulls),
      ...section("Assigned issues", value.issues),
      ...(repo() ? section(`${repo()!.repo}: pull requests`, repo()!.pulls) : []),
      ...(repo() ? section(`${repo()!.repo}: issues`, repo()!.issues) : []),
    ]
  })
  const current = () => rows()[Math.min(selected(), rows().length - 1)]
  const link = (item: Item) => inbox()?.links[itemKey(item)] ?? repo()?.links[itemKey(item)]

  const move = (delta: number) => {
    const next = Math.max(0, Math.min(rows().length - 1, selected() + delta))
    setSelected(next)
    queueMicrotask(() => scroll?.scrollChildIntoView(`gha-row-${next}`))
  }

  const back = () => {
    if (props.from) goToSession(context, props.from)
    else context.ui.router.navigate({ type: "home" })
  }

  const open = async (item: Item) => {
    if (item.kind === "pull") {
      context.ui.router.navigate({ type: "plugin", name: "pr", data: { repo: item.repo, number: item.number, from: props.from } })
      return
    }
    const linked = link(item)
    const action = await context.ui.dialog.select<"start" | "session" | "browser">({
      title: `#${item.number} ${item.title}`,
      options: [
        ...(linked?.sessionID ? [{ title: "Go to its session", value: "session" as const, description: linked.branch }] : []),
        { title: "Work on it in a new session", value: "start" as const, description: "New worktree and branch" },
        { title: "Open on GitHub", value: "browser" as const },
      ],
    })
    if (action === "session" && linked?.sessionID) goToSession(context, linked.sessionID)
    if (action === "start") void startSession(context, { ...item, kind: "issue" })
    if (action === "browser") openUrl(item.url)
  }

  context.keymap.layer(() => ({
    priority: 20,
    commands: [
      { bind: "up", run: () => move(-1) },
      { bind: "k", run: () => move(-1) },
      { bind: "down", run: () => move(1) },
      { bind: "j", run: () => move(1) },
      { bind: "pageup", run: () => move(-10) },
      { bind: "pagedown", run: () => move(10) },
      { bind: "return", run: () => void (current() && open(current()!.item)) },
      { bind: "s", run: () => void (current() && startSession(context, { ...current()!.item, kind: current()!.item.kind })) },
      {
        bind: "v",
        run: () => {
          const item = current()?.item
          if (item?.kind === "pull") void startSession(context, { ...item, kind: "pull" }, "review", "plan")
        },
      },
      {
        bind: "g",
        run: () => {
          const linked = current() && link(current()!.item)
          if (linked?.sessionID) goToSession(context, linked.sessionID)
          else context.ui.toast.show({ message: "No session for this item yet: press s to start one" })
        },
      },
      { bind: "o", run: () => void (current() && openUrl(current()!.item.url)) },
      { bind: "r", run: () => void load(true) },
      {
        bind: "/",
        run: async () => {
          const value = await context.ui.dialog.prompt({ title: "Filter", placeholder: "Title, repository, #number or author", value: filter() })
          if (value !== undefined) {
            setFilter(value)
            setSelected(0)
          }
        },
      },
      { bind: "escape", run: back },
    ],
  }))

  const statusColor = (item: Item) => {
    if (item.kind !== "pull") return theme.text.muted
    if (item.checks === "failure") return theme.text.feedback.error.base
    if (item.checks === "pending") return theme.text.feedback.warning.base
    if (item.checks === "success") return theme.text.feedback.success.base
    return theme.text.muted
  }

  return (
    <box flexDirection="column" flexGrow={1} paddingX={2} paddingY={1}>
      <box flexDirection="row" gap={2}>
        <text fg={theme.text.base}>
          <b>My Work</b>
        </text>
        <Show when={inbox()}>
          {(value) => (
            <text fg={theme.text.muted}>
              @{value().viewer} · updated {relativeTime(value().fetchedAt)}
              {filter() ? ` · filter: ${filter()}` : ""}
            </text>
          )}
        </Show>
        <Show when={loading()}>
          <text fg={theme.text.faint}>loading…</text>
        </Show>
      </box>
      <Show when={error()}>
        <text fg={theme.text.feedback.error.base} wrapMode="word">
          Couldn't load your GitHub work: {error()}
        </text>
      </Show>
      <scrollbox ref={(element: ScrollBoxRenderable) => (scroll = element)} flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} marginTop={1}>
        <Show when={rows().length} fallback={<text fg={theme.text.faint}>{inbox() ? "Nothing here." : "Loading…"}</text>}>
          <For each={rows()}>
            {(row, index) => {
              const active = () => index() === selected()
              const header = () => index() === 0 || rows()[index() - 1]?.section !== row.section
              const item = row.item
              return (
                <box flexDirection="column">
                  <Show when={header()}>
                    <text fg={theme.text.muted} marginTop={index() === 0 ? 0 : 1}>
                      <b>{row.section.toUpperCase()}</b>
                    </text>
                  </Show>
                  <box
                    id={`gha-row-${index()}`}
                    flexDirection="row"
                    gap={1}
                    backgroundColor={active() ? theme.background.raised.high : undefined}
                    onMouseDown={() => setSelected(index())}
                  >
                    <text fg={statusColor(item)} width={2}>
                      {item.kind === "pull" ? (item.checks === "none" ? "○" : checkGlyph(item.checks)) : "◎"}
                    </text>
                    <text fg={theme.text.muted} width={24} wrapMode="none" truncate>
                      {repoName(item.repo)} #{item.number}
                    </text>
                    <text fg={active() ? theme.text.base : theme.text.base} flexGrow={1} wrapMode="none" truncate>
                      {item.title}
                    </text>
                    <text fg={theme.text.muted} wrapMode="none" truncate>
                      {item.kind === "pull"
                        ? [item.isDraft ? "draft" : "", reviewLabel(item.reviewDecision)].filter(Boolean).join(" · ")
                        : item.labels.slice(0, 2).map((label) => label.name).join(", ")}
                    </text>
                    <Show when={link(item)}>
                      <text fg={theme.text.feedback.info.base}>⎇</text>
                    </Show>
                    <text fg={theme.text.faint} width={5} textAlign="right">
                      {relativeTime(item.updatedAt)}
                    </text>
                  </box>
                </box>
              )
            }}
          </For>
        </Show>
      </scrollbox>
      <text fg={theme.text.faint} marginTop={1} wrapMode="none" truncate>
        ↑↓ move · enter open · s session · v review with agent · g go to session · o browser · / filter · r refresh · esc back
      </text>
    </box>
  )
}
