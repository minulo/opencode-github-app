import { createSignal, For, Show, type JSX } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { render } from "solid-js/web"

type Handler = (input: never) => unknown

// OpenCode's desktop app runs a browser engine that has `Promise.try`, and the plugin SDK uses it. Node 22 does not.
const promises = Promise as unknown as { try?: (run: () => unknown) => Promise<unknown> }
promises.try ??= (run) => new Promise((resolve) => resolve(run()))

type MenuEntry = { type?: string; label?: string; disabled?: boolean; onSelect?: () => void }

/** What a toast showed, and its buttons, so a test can press one. */
export type ShownToast = { title: string; description?: string; variant?: string; actions?: Array<{ label: string; run(): void }> }

/** A background job as OpenCode's synced data holds it while it runs: a shell or a subagent a session left running. */
export type LiveJob =
  | { kind: "shell"; id: string; sessionID: string; status: "running"; time: { started: number }; shellID: string; command: string }
  | { kind: "subagent"; id: string; sessionID: string; status: "running"; time: { started: number }; childSessionID: string; agent: string; description: string }
  | { kind: "image" | "video" | "codemode"; id: string; sessionID: string; status: "running"; time: { started: number } }

/** A background task of the session on screen, as the host lists it above the composer. */
export type LiveTask = { id: string; type: "shell" | "subagent"; label: string; agent?: string }

/**
 * What the app's synced data says now: the sessions running, waiting for an approval, and waiting for an answer, and
 * the background jobs still running. `tasks` are the background tasks the host shows for the session on screen.
 */
export type Live = { running: string[]; approval: string[]; question: string[]; jobs?: LiveJob[]; tasks?: LiveTask[] }

/**
 * A stand-in for OpenCode's desktop app, for rendering the plugin's panel in tests: the host's UI kit as plain
 * elements, and an RPC client answered by `handlers`. Every call is recorded in `calls`. With `live`, the app has
 * synced data for its own server, as the desktop app does once it mounts; without it, it has none yet.
 */
export function host(handlers: Record<string, Handler>, options: { live?: Live } = {}) {
  const calls: Array<{ method: string; input: unknown }> = []
  const toasts: ShownToast[] = []
  const [live, setLive] = createStore<Live>(options.live ?? { running: [], approval: [], question: [] })
  /** The sessions whose running jobs the panel asked the app to fetch, in order. */
  const jobSyncs: string[] = []
  const data = {
    session: {
      status: (id: string) => (live.running.includes(id) ? "running" : "idle"),
      active: () => [...live.running],
      permission: { sessions: () => [...live.approval] },
      form: { sessions: () => [...live.question] },
    },
    // Running background jobs, by the session that owns them. A job leaves the list when it ends.
    job: {
      list: (id: string) => (live.jobs ?? []).filter((job) => job.sessionID === id),
      sync: async (id: string) => void jobSyncs.push(id),
    },
  }
  const opened: unknown[] = []
  const drafts: unknown[] = []
  /** The text put in each session's composer, by session id. */
  const composed: Record<string, string> = {}
  /** The session on screen. Opening a tab does not route to it by itself: a test says when the app gets there. */
  const [routed, setRouted] = createSignal<{ id: string }>()
  /** Each session's side panel, as the host keeps it: the tabs in its strip and the one on screen, by panel key. */
  const [panels, setPanels] = createStore<Record<string, { tabs: string[]; visible?: string }>>({})
  const shown: Array<{ key: string; session: string; options?: unknown }> = []
  /** Listeners of the server part's events, by name; `emit` delivers one as the RPC client does. */
  const listeners: Record<string, Array<(event: { data: unknown }) => void>> = {}
  const members: Record<string, unknown> = {
    events: {
      on: (name: string, listener: (event: { data: unknown }) => void) => {
        listeners[name] = [...(listeners[name] ?? []), listener]
        return () => void (listeners[name] = (listeners[name] ?? []).filter((entry) => entry !== listener))
      },
    },
  }
  const emit = (name: string, data: unknown) => (listeners[name] ?? []).forEach((listener) => listener({ data }))
  const rpc = new Proxy(members, {
    get(target, name) {
      if (typeof name !== "string" || name === "then") return undefined
      if (name in target) return target[name]
      return async (input: unknown) => {
        calls.push({ method: name, input })
        const handler = handlers[name] as ((input: unknown) => unknown) | undefined
        if (!handler) throw { _tag: "RpcError", type: "rpc.method_not_found", message: `No handler for ${name}` }
        return handler(input)
      }
    },
  })

  const [prefs, setPrefs] = createStore({ collapsed: [] as string[] })
  type Props = { children?: JSX.Element; onClick?: () => void; disabled?: boolean; label?: string; name?: string; variant?: string }
  const ui = {
    Icon: (props: Props) => <i data-icon={props.name} />,
    Button: (props: Props) => (
      <button onClick={props.onClick} disabled={props.disabled} data-variant={props.variant}>
        {props.children}
      </button>
    ),
    IconButton: (props: Props) => <button aria-label={props.label} onClick={props.onClick} />,
    Tooltip: (props: Props) => <>{props.children}</>,
    // The trigger opens the entries as buttons; choosing one runs it and closes the menu, as the host's menu does.
    Menu: (props: Props & { items?: readonly MenuEntry[] }) => {
      const [open, setOpen] = createSignal(false)
      return (
        <span data-menu>
          <button aria-label={props.label} aria-expanded={open()} onClick={() => setOpen(!open())} />
          <Show when={open()}>
            <div role="menu" aria-label={props.label}>
              <For each={(props.items ?? []).filter((entry) => !entry.type || entry.type === "item")}>
                {(entry) => (
                  <button
                    role="menuitem"
                    disabled={entry.disabled}
                    onClick={() => {
                      setOpen(false)
                      entry.onSelect?.()
                    }}
                  >
                    {entry.label}
                  </button>
                )}
              </For>
            </div>
          </Show>
        </span>
      )
    },
    Loader: () => <span role="progressbar" />,
    Dialog: (props: Props & { title?: string; footer?: JSX.Element; size?: string }) => (
      <div role="dialog" aria-label={props.title} data-size={props.size ?? "fit"}>
        <h2>{props.title}</h2>
        {props.children}
        {props.footer}
      </div>
    ),
    // Links are real links, as the host's are, so a test can click one. The rest of the Markdown stays as written.
    Markdown: (props: { text?: string }) => (
      <div>
        {(props.text ?? "").split(/(\[[^\]]*\]\([^)]*\))/).map((part) => {
          const link = part.match(/^\[([^\]]*)\]\(([^)]*)\)$/)
          return link ? <a href={link[2]}>{link[1]}</a> : part
        })}
      </div>
    ),
    // Typing reports each change, and Enter submits, as the host's text input does.
    TextInput: (props: { label?: string; value?: string; onInput?: (value: string) => void; onSubmit?: () => void }) => (
      <input
        aria-label={props.label}
        value={props.value ?? ""}
        onInput={(event) => props.onInput?.(event.currentTarget.value)}
        onKeyDown={(event) => event.key === "Enter" && props.onSubmit?.()}
      />
    ),
    SettingsLayout: (props: Props & { title?: string }) => (
      <section aria-label={props.title}>
        <h1>{props.title}</h1>
        {props.children}
      </section>
    ),
    SettingsSection: (props: Props & { title?: string; footer?: JSX.Element }) => (
      <section aria-label={props.title}>
        <h2>{props.title}</h2>
        {props.children}
        {props.footer}
      </section>
    ),
    SettingsRow: (props: Props & { title?: string; description?: string }) => (
      <div data-setting>
        <span>{props.title}</span>
        <span>{props.description}</span>
        {props.children}
      </div>
    ),
    Select: (props: { label?: string }) => <select aria-label={props.label} />,
    // As the host does: the switch shows its label and description itself unless it is told to hide them.
    Switch: (props: { label?: string; description?: string; hideLabel?: boolean; checked?: boolean; onChange?: (checked: boolean) => void }) => (
      <span data-switch data-hide-label={props.hideLabel ? "" : undefined}>
        {props.hideLabel ? undefined : <span>{props.label}</span>}
        {props.hideLabel ? undefined : <span>{props.description}</span>}
        <input
          type="checkbox"
          aria-label={props.label}
          checked={props.checked}
          onChange={(event) => props.onChange?.(event.currentTarget.checked)}
        />
      </span>
    ),
  }

  const ctx = {
    id: "github-app",
    ui,
    icons: { pull: "pull", draft: "draft", merged: "merged", closed: "closed", issue: "issue", issueClosed: "issue-closed", commit: "commit", agent: "agent", working: "working", folderOpen: "folder-open", newIssue: "new-issue" },
    stores: {
      prefs: {
        get value() {
          return prefs
        },
        update: (change: (draft: { collapsed: string[] }) => undefined) => setPrefs(produce(change)),
      },
    },
    client: { rpc: () => rpc },
    // The session on screen carries the background tasks the host shows above its composer.
    sessions: {
      current: () => {
        const session = routed()
        return session && { ...session, background: [...(live.tasks ?? [])] }
      },
      list: () => [],
    },
    screen: {
      current: () => {
        const session = routed()
        return session && { composer: { setText: (text: string) => void (composed[session.id] = text) } }
      },
    },
    tabs: {
      list: () => opened.map((ref) => ({ session: { id: (ref as { id: string }).id } })),
      open: (ref: unknown) => void opened.push(ref),
    },
    // The side panel is kept per session, as the host keeps it.
    layout: {
      open: (key: string, session: { id: string }, options?: { tab?: string }) => {
        shown.push({ key, session: session.id, options })
        // `append` adds the tab without selecting it, so what the pane shows stays.
        const visible = options?.tab === "append" ? panels[session.id]?.visible : key
        setPanels(session.id, { tabs: [...new Set([...(panels[session.id]?.tabs ?? []), key])], visible })
      },
      state: (key: string, session: { id: string }) =>
        panels[session.id]?.visible === key ? ("visible" as const) : panels[session.id]?.tabs.includes(key) ? ("open" as const) : ("closed" as const),
      stored: (session: { id: string }) => (panels[session.id]?.tabs ?? []).map((key) => key.slice(key.indexOf(":") + 1)),
      hide: (key: string, session: { id: string }) => {
        if (panels[session.id]?.visible === key) setPanels(session.id, "visible", undefined)
      },
      // The side region is open while it shows a tab, ours or another plugin's.
      side: { opened: (session: { id: string }) => panels[session.id]?.visible !== undefined },
      draft: (input: unknown) => void drafts.push(input),
    },
    dialogs: {
      // A dialog renders into the page, as the host's does, so a test can read it.
      open: (content: (dialog: { close(): void }) => JSX.Element) => {
        const layer = document.createElement("div")
        document.body.append(layer)
        const handle = { close: () => (dispose(), layer.remove()) }
        const dispose = render(() => content(handle), layer)
        return handle
      },
      confirm: async () => false,
      select: async () => undefined,
    },
    toast: { show: (shown: ShownToast) => (toasts.push(shown), { dismiss() {} }) },
    ...(options.live ? { servers: { list: () => ["sidecar"], get: (id: string) => (id === "sidecar" ? { id, data } : undefined) } } : {}),
    desktop: undefined as undefined | { pick: (options?: unknown) => Promise<readonly string[]> },
    system: { openExternal: () => undefined, copy: async () => undefined },
    links: { open: () => true },
    appearance: { font: () => "monospace", mode: () => "dark" as const },
    attention: { notify: async () => ({ notification: false, sound: false }) },
  }
  const route = (id: string | undefined) => void setRouted(id ? { id } : undefined)
  return { ctx, calls, opened, drafts, composed, route, shown, toasts, setLive, emit, jobSyncs }
}

/**
 * Where the host shows a panel render, as `usePanel()` returns it: in the side region unless `placement` says
 * otherwise, with the inner sidebar open unless `opened` is false. OpenCode 2.4.3 tells which edge the inner sidebar
 * is on; give `side` to stand in for it, and leave it out for 2.4.1 and 2.4.2, which do not.
 */
export function panelFrame(options: { placement?: "side" | "mobile"; opened?: boolean; width?: number; side?: "start" | "end" } = {}) {
  const [opened, setOpened] = createSignal(options.opened ?? true)
  const [width, setWidth] = createSignal(options.width ?? 260)
  const [side, setSide] = createSignal(options.side ?? "start")
  return {
    visible: () => true,
    present: () => true,
    placement: () => options.placement ?? "side",
    reserve: () => false,
    animate: () => true,
    open: () => [] as string[],
    sidebar: {
      opened,
      width,
      transition: () => true,
      resize: (value: number) => void setWidth(value),
      toggle: () => void setOpened(!opened()),
      ...(options.side ? { side, move: (value: "start" | "end") => void setSide(value) } : {}),
    },
  }
}

/** Waits until `check` returns something truthy, and returns it. */
export async function until<T>(check: () => T | undefined | false | null, timeout = 3_000): Promise<T> {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out. The page shows: ${document.body.textContent}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** The button whose text or accessible name is exactly `name`. */
export function button(container: HTMLElement, name: string) {
  return [...container.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === name || element.getAttribute("aria-label") === name,
  )
}
