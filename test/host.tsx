import { createSignal, type JSX } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { render } from "solid-js/web"

type Handler = (input: never) => unknown

// OpenCode's desktop app runs a browser engine that has `Promise.try`, and the plugin SDK uses it. Node 22 does not.
const promises = Promise as unknown as { try?: (run: () => unknown) => Promise<unknown> }
promises.try ??= (run) => new Promise((resolve) => resolve(run()))

/**
 * A stand-in for OpenCode's desktop app, for rendering the plugin's panel in tests: the host's UI kit as plain
 * elements, and an RPC client answered by `handlers`. Every call is recorded in `calls`.
 */
export function host(handlers: Record<string, Handler>) {
  const calls: Array<{ method: string; input: unknown }> = []
  const opened: unknown[] = []
  const drafts: unknown[] = []
  /** The text put in each session's composer, by session id. */
  const composed: Record<string, string> = {}
  /** The session on screen. Opening a tab does not route to it by itself: a test says when the app gets there. */
  const [routed, setRouted] = createSignal<{ id: string }>()
  /** Each session's side panel, as the host keeps it: the tabs in its strip and the one on screen, by panel key. */
  const [panels, setPanels] = createStore<Record<string, { tabs: string[]; visible?: string }>>({})
  const shown: Array<{ key: string; session: string; options?: unknown }> = []
  const members: Record<string, unknown> = { events: { on: () => () => undefined } }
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
  type Props = { children?: JSX.Element; onClick?: () => void; disabled?: boolean; label?: string; name?: string }
  const ui = {
    Icon: (props: Props) => <i data-icon={props.name} />,
    Button: (props: Props) => (
      <button onClick={props.onClick} disabled={props.disabled}>
        {props.children}
      </button>
    ),
    IconButton: (props: Props) => <button aria-label={props.label} onClick={props.onClick} />,
    Tooltip: (props: Props) => <>{props.children}</>,
    Menu: (props: Props) => <button aria-label={props.label} />,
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
    TextInput: (props: { label?: string; value?: string }) => <input aria-label={props.label} value={props.value ?? ""} />,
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
    icons: { pull: "pull", draft: "draft", merged: "merged", closed: "closed", issue: "issue", issueClosed: "issue-closed", commit: "commit", agent: "agent", working: "working" },
    stores: {
      prefs: {
        get value() {
          return prefs
        },
        update: (change: (draft: { collapsed: string[] }) => undefined) => setPrefs(produce(change)),
      },
    },
    client: { rpc: () => rpc },
    sessions: { current: () => routed(), list: () => [] },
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
      open: (key: string, session: { id: string }, options?: unknown) => {
        shown.push({ key, session: session.id, options })
        setPanels(session.id, { tabs: [...new Set([...(panels[session.id]?.tabs ?? []), key])], visible: key })
      },
      state: (key: string, session: { id: string }) =>
        panels[session.id]?.visible === key ? ("visible" as const) : panels[session.id]?.tabs.includes(key) ? ("open" as const) : ("closed" as const),
      stored: (session: { id: string }) => (panels[session.id]?.tabs ?? []).map((key) => key.slice(key.indexOf(":") + 1)),
      hide: (key: string, session: { id: string }) => {
        if (panels[session.id]?.visible === key) setPanels(session.id, "visible", undefined)
      },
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
    toast: { show: () => ({ dismiss() {} }) },
    system: { openExternal: () => undefined, copy: async () => undefined },
    links: { open: () => true },
    appearance: { font: () => "monospace", mode: () => "dark" as const },
    attention: { notify: async () => ({ notification: false, sound: false }) },
  }
  const route = (id: string | undefined) => void setRouted(id ? { id } : undefined)
  return { ctx, calls, opened, drafts, composed, route, shown }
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
