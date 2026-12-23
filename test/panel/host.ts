import { build } from "esbuild"
import type { Route } from "../../src/gui/nav"
import { options } from "../../scripts/build-gui.mjs"
import { handlers as fixtures } from "../fixtures"

/**
 * A stand-in for OpenCode's desktop app. It runs the panel as it is shipped, one bundle without a page or Node, and
 * records the `ui.*` nodes the panel draws, so a test can read what is on screen and press it.
 */

const bundle = build({ ...options, write: false, logLevel: "silent" }).then((result) => result.outputFiles[0].text)

type Props = Record<string, unknown> & { key?: string; label?: string; help?: string; role?: string; disabled?: boolean }
type Drawn = { type: string; props: Props; words: string; children: Drawn[] }
type Handler = (input: never) => unknown

const isNode = (value: unknown): value is Drawn => !!value && typeof value === "object" && "type" in value && "words" in value

/** The words and nodes in what a view hands a `ui.*` call as its children. */
function childrenOf(value: unknown): Drawn[] {
  if (Array.isArray(value)) return value.flatMap(childrenOf)
  if (isNode(value)) return [value]
  if (typeof value === "string" || typeof value === "number") {
    // The app draws an empty text as an empty line, which no view means to have.
    if (value === "") throw new Error("An empty text was drawn")
    return [{ type: "text", props: {}, words: String(value), children: [] }]
  }
  return []
}

type Segment = string | { text?: string } | undefined | null | false

/** What each `ui.*` call draws. Every other one is a box of some kind: its props, then its children. */
const kit: Record<string, (...args: never[]) => Drawn> = {
  text: (words: string | number, props: Props = {}) => ({ type: "text", props, words: String(words), children: [] }),
  shimmer: (words: string, props: Props = {}) => ({ type: "text", props, words, children: [] }),
  rich: (items: Segment[], props: Props = {}) => ({
    type: "text",
    props,
    words: items.map((item) => (typeof item === "string" ? item : item ? (item.text ?? "") : "")).join(""),
    children: [],
  }),
  icon: (name: string, props: Props = {}) => ({ type: "icon", props: { ...props, icon: name }, words: "", children: [] }),
  markdown: (props: Props & { source: string }) => ({ type: "markdown", props, words: props.source, children: [] }),
  radio: (props: Props & { text: string; description?: string }) => ({ type: "radio", props: { label: props.text, ...props }, words: [props.text, props.description].join(" "), children: [] }),
  dialogHeader: (props: Props & { title: string; description?: string }) => ({ type: "header", props, words: [props.title, props.description].filter(Boolean).join("\n"), children: [] }),
  settingsList: (props: Props & { title?: string }, rows: unknown) => ({ type: "settings", props, words: props.title ?? "", children: childrenOf(rows) }),
  settingsRow: (props: Props & { title: string; description?: string }, control: unknown) => ({
    type: "setting",
    props,
    words: [props.title, props.description].filter(Boolean).join("\n"),
    children: childrenOf(control),
  }),
  virtualList: (props: Props & { count: number; renderRow: (index: number) => unknown }) => ({
    type: "list",
    props,
    words: "",
    children: childrenOf(Array.from({ length: props.count }, (_, index) => props.renderRow(index))),
  }),
}

const ui = new Proxy(kit as Record<string, unknown>, {
  get: (known, type: string) => {
    if (type === "default") return ui
    if (type === "__esModule") return true
    return known[type] ?? ((props: Props = {}, children?: unknown): Drawn => ({ type, props, words: "", children: childrenOf(children) }))
  },
})

/** An event the app or the panel fires, and anyone can hear. */
function event<Args extends unknown[]>() {
  const heard = new Set<(...args: Args) => void>()
  let version = 0
  return {
    Connect: (run: (...args: Args) => void) => (heard.add(run), { Disconnect: () => heard.delete(run) }),
    Fire: (...args: Args) => {
      version++
      for (const run of [...heard]) run(...args)
    },
    Version: () => version,
  }
}

/** What is on screen in one place: a panel tab, a dialog, a settings page, a chat button. */
export class Screen {
  constructor(private readonly root: Drawn | undefined) {}

  /** Every node, in reading order. */
  get nodes(): Drawn[] {
    const all: Drawn[] = []
    // What is drawn unseen, such as the copy of a name that is only there to be measured, is not on screen.
    const walk = (node: Drawn) => void (node.props.opacity !== 0 && (all.push(node), node.children.forEach(walk)))
    if (this.root) walk(this.root)
    return all
  }

  /** Everything written on it, a line for each piece of text. */
  get text(): string {
    return this.nodes
      .map((node) => node.words)
      .filter(Boolean)
      .join("\n")
  }

  has = (words: string) => this.text.includes(words)

  /** The name a screen reader says: the label, else the words inside. */
  static nameOf(node: Drawn): string {
    return node.props.label ?? new Screen(node).nodes.map((entry) => entry.words).filter(Boolean).join(" ")
  }

  /** What can be used under `name`: exactly that, else the first whose name has it in it. */
  find(name: string): Drawn | undefined {
    const usable = this.nodes.filter((node) => (node.props.role === "button" || ["onPress", "onChange", "editor", "onLink"].some((key) => key in node.props)) && !node.props.key?.endsWith(":cover"))
    return usable.find((node) => Screen.nameOf(node) === name) ?? usable.find((node) => Screen.nameOf(node).includes(name))
  }

  /** The part of the screen inside the node with this key. */
  within(key: string): Screen {
    return new Screen(this.nodes.find((node) => node.props.key === key))
  }

  /** The names of everything that can be pressed, in order. */
  get buttons(): string[] {
    return this.nodes.filter((node) => "onPress" in node.props && !node.props.key?.endsWith(":cover")).map(Screen.nameOf)
  }
}

type Session = { id: string; directory: string; title: string; status?: string }
type Editor = ReturnType<typeof makeEditor>

function makeEditor(initial: string) {
  let text = initial
  const Changed = event<[string]>()
  const KeyPressed = event<[string]>()
  const field = {
    focused: false,
    Changed,
    KeyPressed,
    Text: () => text,
    SetText: (next: string) => {
      text = next
      Changed.Fire(next)
    },
    Focus: () => void (field.focused = true),
  }
  return field
}

/** Tests don't wait for the panel's pauses: short ones are 50 times shorter. The minutes between refreshes stay. */
function scheduler(longest = 3) {
  const timers = new Set<NodeJS.Timeout>()
  const delay = (seconds: number, run: () => void) => {
    const timer = setTimeout(() => (timers.delete(timer), run()), seconds > longest ? seconds * 1000 : seconds * 20)
    timers.add(timer)
    return timer
  }
  return {
    task: {
      delay,
      defer: (run: () => void) => delay(0, run),
      cancel: (timer: NodeJS.Timeout) => void (clearTimeout(timer), timers.delete(timer)),
      wait: (seconds: number) => new Promise<void>((resolve) => void delay(seconds, resolve)),
    },
    stop: () => timers.forEach((timer) => clearTimeout(timer)),
  }
}

export type Options = {
  /** Answers to the panel's calls to the server part, in place of the ones in test/fixtures.ts. */
  answers?: Record<string, Handler>
  /** The app's sessions. The first is on screen, unless `home`. */
  sessions?: Session[]
  /** No session is on screen. */
  home?: boolean
  /** The session list beside the page is hidden. */
  closed?: boolean
  /** The app keeps inner sidebars at this edge. */
  side?: "start" | "end"
  narrow?: boolean
  /** The user asked for less motion. */
  still?: boolean
  platform?: "macos" | "windows" | "linux"
  /** The background jobs the server says are running. */
  jobs?: Array<{ id: string; kind: string; sessionID: string; status: "running" }>
  /** The longest pause that is shortened, in seconds: 3, unless a test has a longer one to see through. */
  pause?: number
  /** What the panel kept the last time it ran. */
  kept?: Record<string, unknown>
}

const running = new Set<() => void>()

/** Stops every app a test started. */
export function closeAll() {
  for (const stop of running) stop()
  running.clear()
}

/** The two sessions of test/fixtures.ts: one works in a repository, the other is a chat. */
export const SESSION: Session = { id: "ses_1", directory: "/work/retry-upload", title: "Retry uploads" }
export const CHAT: Session = { id: "ses_2", directory: "/home/m", title: "What does the limiter do?" }

/** Starts the app with the panel in it. */
export async function start(options: Options = {}) {
  const answers: Record<string, Handler> = { ...(fixtures as unknown as Record<string, Handler>), ...options.answers }
  const calls: Array<{ method: string; input: unknown }> = []
  const { task, stop } = scheduler(options.pause)
  running.add(stop)

  const sessions = new Map((options.sessions ?? [SESSION]).map((session) => [session.id, session]))
  let routed: string | undefined = options.home ? undefined : [...sessions.keys()][0]
  const sidebar = { opened: !options.closed, side: options.side ?? "start" }

  const toasts: Array<{ title: string; description?: string; variant?: string; actions?: Array<{ label: string; run: () => void }>; gone?: boolean }> = []
  const composed: Record<string, string> = {}
  const drafts: unknown[] = []
  const external: string[] = []
  const copied: string[] = []
  const files: unknown[] = []
  const settingsOpened: unknown[] = []
  let menu: { items: Array<{ id?: string; title?: string; kind?: string }>; pick: (id: string | null) => void } | undefined
  let question: { title: string; body?: string; confirmLabel?: string } | undefined
  let settle: ((yes: boolean) => void) | undefined
  let choosing: { title: string; options: Array<{ value: string; label: string; group?: string }>; pick: (value: string | null) => void } | undefined
  let dialog: string | undefined
  let folder: string | null = null

  /** Each session's side panel, as the app keeps it: its tabs, and the one on screen. */
  const panels: Record<string, { tabs: string[]; visible?: string }> = {}
  const panelOf = (session: string) => (panels[session] ??= { tabs: [] })
  const panelKey = (key: string) => (key.includes(":") ? key : `github-app:${key}`)

  const contributions = {
    panels: [] as PanelSpec[],
    dialogs: [] as DialogSpec[],
    commands: [] as CommandSpec[],
    pills: [] as ComposerPillSpec[],
    menuItems: [] as SessionPanelMenuItemSpec[],
    titlebar: [] as TitlebarItemSpec[],
    codeBlocks: [] as CodeBlockSpec[],
    links: [] as LinkHandlerSpec[],
    settings: [] as SettingsPageSpec[],
  }
  const add = (list: unknown[]) => (spec: unknown) => (list.push(spec), { Refresh: () => undefined, Withdraw: () => undefined })

  const events: Record<string, ReturnType<typeof event<[{ type: string; data: unknown }]>>> = {}
  const RoutedChanged = event<[]>()
  const SessionsChanged = event<[Session]>()
  const Connected = event<[boolean]>()
  const memory: Record<string, unknown> = options.kept ?? {}
  const stored = (name: string, initial: unknown) => {
    const Changed = (memoryChanged[name] ??= event<[]>())
    return {
      Get: () => (name in memory ? memory[name] : initial),
      Set: (value: unknown) => {
        memory[name] = value
        Changed.Fire()
      },
      Changed,
    }
  }
  const memoryChanged: Record<string, ReturnType<typeof event<[]>>> = {}

  const services = {
    Server: {
      RpcAsync: async (_plugin: string, method: string, input: unknown) => {
        calls.push({ method, input })
        const answer = answers[method]
        if (!answer) return { ok: false, status: 404, text: "", json: { type: "rpc.method_not_found", message: `No handler for ${method}` } }
        try {
          return { ok: true, status: 200, text: "", json: { output: await answer(input as never) } }
        } catch (error) {
          return { ok: false, status: 500, text: "", json: error instanceof Error ? { message: error.message } : error }
        }
      },
      RequestAsync: async () => ({ ok: true, status: 200, text: "", json: { data: options.jobs ?? [] } }),
      OnEvent: (name: string) => (events[name] ??= event()),
      Connected,
      IsLocal: () => true,
    },
    Sessions: {
      Routed: () => (routed ? sessions.get(routed) : null),
      Get: (id: string) => sessions.get(id) ?? null,
      RoutedChanged,
      Changed: SessionsChanged,
    },
    Layout: {
      OpenPanel: (panel: string, { sessionId = routed, instance = panel, mode = "open" }: OpenPanelOptions = {}) => {
        const at = panelOf(sessionId!)
        const key = `github-app:${instance}`
        if (!at.tabs.includes(key)) at.tabs.push(key)
        // `append` adds the tab without selecting it.
        if (mode !== "append") at.visible = key
      },
      HidePanel: () => void delete panelOf(routed!).visible,
      PanelState: (key: string, session = routed) => {
        const at = panelOf(session ?? "")
        return at.visible === panelKey(key) ? "visible" : at.tabs.includes(panelKey(key)) ? "listed" : "closed"
      },
      StoredPanels: (session = routed) => [...panelOf(session ?? "").tabs],
      RegionOpen: (session = routed) => panelOf(session ?? "").visible !== undefined,
      PanelSidebar: () => sidebar,
      TogglePanelSidebar: () => void (sidebar.opened = !sidebar.opened),
      Narrow: () => !!options.narrow,
      NewDraft: (draft: unknown) => void drafts.push(draft),
      OpenSettings: (page: unknown) => void settingsOpened.push(page),
    },
    Dialog: {
      Open: (id: string) => void (dialog = id),
      Close: () => void (dialog = undefined),
      IsOpen: (id: string) => dialog === id,
      ConfirmAsync: (spec: { title: string; body?: string }) =>
        new Promise<boolean>((resolve) => {
          question = spec
          settle = resolve
        }),
      SelectAsync: (spec: { title: string; options: Array<{ value: string; label: string; group?: string }> }) =>
        new Promise<string | null>((resolve) => {
          choosing = { ...spec, pick: resolve }
        }),
    },
    Toast: {
      Show: (spec: (typeof toasts)[number]) => {
        toasts.push(spec)
        return { Dismiss: () => void (spec.gone = true), Update: (next: object) => void Object.assign(spec, next) }
      },
    },
    Menu: {
      OpenAsync: ({ items }: { items: Array<{ id?: string; title?: string }> }) =>
        new Promise<string | null>((resolve) => {
          menu = { items, pick: (id) => ((menu = undefined), resolve(id)) }
        }),
    },
    Tabs: { Open: ({ sessionId }: { sessionId: string }) => route(sessionId) },
    Composer: { Active: () => !!routed, SetText: (text: string) => void (composed[routed!] = text) },
    Workspace: { OpenFile: (session: string, path: string) => void files.push({ session, path }), PickDirectoryAsync: async () => folder },
    Theme: { Resolve: (color: string) => (color === "bg-base" ? "#161616FF" : "#A0A0A0FF"), Changed: event<[]>() },
    System: { OpenExternal: (url: string) => void external.push(url), CopyText: (text: string) => void copied.push(text) },
    Notifications: { Notify: () => undefined },
    App: { Platform: options.platform ?? "macos" },
    Store: { Value: stored, Memory: stored },
  }

  const context = {
    services,
    CreateSignal: event,
    CreateEditor: makeEditor,
    AddPanel: add(contributions.panels),
    AddDialog: add(contributions.dialogs),
    AddCommand: add(contributions.commands),
    AddComposerPill: add(contributions.pills),
    AddMenuItem: add(contributions.menuItems),
    AddTitlebarItem: add(contributions.titlebar),
    AddCodeBlock: add(contributions.codeBlocks),
    AddLinkHandler: add(contributions.links),
    AddSettingsPage: add(contributions.settings),
  }

  function route(id: string | undefined) {
    if (id && !sessions.has(id)) sessions.set(id, { id, directory: `/code/${id}`, title: id })
    routed = id
    RoutedChanged.Fire()
  }

  const modules: Record<string, unknown> = { "@opencode/ui": ui, "@opencode/plugin": { defineWindow: (setup: unknown) => setup } }
  const loaded = { exports: undefined as unknown }
  // The app's engine has none of these. A panel that uses one fails here as it would there.
  const missing = ["setTimeout", "setInterval", "queueMicrotask", "document", "window", "localStorage", "fetch", "process"]
  new Function("require", "module", "exports", "task", ...missing, await bundle)((name: string) => modules[name], loaded, {}, task)
  ;(loaded.exports as (ctx: unknown) => void)(context)

  /** Draws as the app does: a memo whose version is unchanged isn't drawn again, so what it shows is what it showed. */
  const memos = new Map<string, { version: unknown; node: Drawn }>()
  const viewOf = (place: string) => ({
    dark: true,
    reducedMotion: !!options.still,
    Memo: (id: string, version: unknown, draw: () => Drawn) => {
      const known = memos.get(`${place}:${id}`)
      if (known && known.version === version) return known.node
      const node = draw()
      memos.set(`${place}:${id}`, { version, node })
      return node
    },
  })
  const screen = (place: string, draw: (view: never) => unknown) => {
    const node = draw(viewOf(place) as never)
    return new Screen(isNode(node) ? node : undefined)
  }

  const drawPanel = (instance = "work", width = 900): Screen =>
    screen(`panel:${instance}`, (view) =>
      contributions.panels[0].render(view, {
        sessionId: routed ?? "",
        directory: "",
        active: true,
        placement: options.narrow ? "mobile" : "side",
        width,
        height: 900,
        instance,
      }),
    )

  const github = () => drawPanel()

  const press = async (name: string, where: () => Screen | undefined = github) => {
    const node = await until(() => where()?.find(name), `something called “${name}” to press`)
    if (node.props.disabled) throw new Error(`“${name}” can't be pressed`)
    if (typeof node.props.onPress === "function") node.props.onPress({ kind: "press" })
    else if (typeof node.props.onLink === "function") node.props.onLink({ kind: "link", href: "#" })
    else (node.props.onChange as (event: object) => void)({ kind: "change", checked: !node.props.checked })
  }

  const app = {
    panelSpecs: contributions.panels,
    commandSpecs: contributions.commands,
    calls,
    toasts,
    composed,
    drafts,
    external,
    copied,
    files,
    panels,
    memory,
    settingsOpened,
    sidebar,
    route,
    /** The session on screen. */
    current: () => routed,
    /** What the panel asked the server part for by this name, in order. */
    called: (method: string) => calls.filter((call) => call.method === method).map((call) => call.input as Record<string, unknown>),
    /** The panel's tab for `instance`: the GitHub tab, unless another is named. */
    panel: drawPanel,
    dialog: () => {
      const spec = contributions.dialogs.find((entry) => entry.id === dialog)
      return spec ? screen(`dialog:${dialog}`, (view) => spec.render(view, {} as never)) : undefined
    },
    dialogId: () => dialog,
    /** Closes the dialog as Escape does. */
    dismiss: () => {
      const spec = contributions.dialogs.find((entry) => entry.id === dialog)
      dialog = undefined
      spec?.onDismiss?.()
    },
    settings: () => screen("settings", (view) => contributions.settings[0].render(view, {} as never)),
    chat: (code: string, session = routed) => screen("chat", (view) => contributions.codeBlocks[0].render(view, { code, language: "github-app", ...(session ? { sessionId: session } : {}) })),
    pill: (id: string) => contributions.pills.find((entry) => entry.id === id)?.show?.({ sessionId: routed!, directory: sessions.get(routed!)!.directory } as never) ?? undefined,
    /** The GitHub button at the top of the window. */
    button: () => contributions.titlebar[0].show(),
    pressButton: () => contributions.titlebar[0].run!(),
    run: (id: string, input?: string) => contributions.commands.find((entry) => entry.id === id)!.run(input),
    /** Follows a link in the app, such as one in a chat. Says whether the panel took it. */
    link: (href: string) => {
      const handler = contributions.links.find((entry) => entry.match({ href } as never))
      handler?.open({ href } as never)
      return !!handler
    },
    menu: () => menu,
    question: () => question,
    answer: (yes: boolean) => {
      question = undefined
      settle?.(yes)
    },
    choosing: () => choosing,
    choose: (value: string | null) => {
      const { pick } = choosing!
      choosing = undefined
      pick(value)
    },
    pickFolder: (path: string | null) => void (folder = path),
    /** The server part tells the panel something. */
    emit: (name: string, data: unknown) => events["rpc.github-app."]?.Fire({ type: `rpc.github-app.${name}`, data }),
    jobUpdate: (info: unknown) => events["experimental.job.updated"]?.Fire({ type: "experimental.job.updated", data: { info } }),
    /** The app says something new of a session. */
    change: (id: string, patch: Partial<Session>) => {
      const next = { ...sessions.get(id)!, ...patch }
      sessions.set(id, next)
      SessionsChanged.Fire(next)
    },
    until,
    /** Waits for something to use under `name`, and presses it. */
    press,
    /** Types into the field called `name`; with `enter`, submits it too. */
    type: async (name: string, text: string, { enter = false, where = github as () => Screen | undefined } = {}) => {
      const node = await until(() => where()?.nodes.find((entry) => "editor" in entry.props && entry.props.label === name), `a field called “${name}”`)
      ;(node.props.editor as Editor).SetText(text)
      if (enter) (where()!.nodes.find((entry) => entry.props.key === node.props.key)!.props.onSubmit as () => void)()
    },
    /** Presses `key` in the field called `name`. */
    key: (name: string, key: string, where: () => Screen | undefined = github) =>
      (where()!.nodes.find((entry) => "editor" in entry.props && entry.props.label === name)!.props.editor as Editor).KeyPressed.Fire(key),
    /** Follows a link in what someone wrote; with `mod`, holding Ctrl or Command. */
    follow: async (href: string, mod = false) => {
      const node = await until(() => drawPanel().nodes.find((entry) => entry.type === "markdown" && entry.words.includes(`](${href})`)), `a link to ${href}`)
      ;(node.props.onLink as (event: object) => void)({ kind: "link", href, mod })
    },
    /** The trail above the page, such as `acme/app / Pull requests / #7`. Home has none. */
    trail: () => {
      const bar = drawPanel().nodes.find((node) => node.props.role === "group" && node.props.label === "GitHub")
      return bar ? new Screen(bar).nodes.map((node) => node.words).filter((words) => words && words !== "/").join(" / ") : "home"
    },
    /** The tab on screen on the page, by its name. */
    tab: () => drawPanel().buttons.find((name) => name.endsWith(", selected"))?.replace(", selected", ""),
    /** Opens the menu called `name` and picks `entry` in it. */
    pick: async (name: string, entry: string, where: () => Screen | undefined = github) => {
      await press(name, where)
      const { items, pick } = await until(() => menu, `the menu “${name}”`)
      const item = items.find((candidate) => candidate.title === entry)
      if (!item) throw new Error(`No “${entry}” in ${items.map((candidate) => candidate.title).join(", ")}`)
      pick(item.id!)
    },
    /** Waits until the GitHub tab says `words`. */
    shows: (words: string, where: () => Screen | undefined = github) => until(() => where()?.has(words), `“${words}”`, () => where()?.text),
  }
  return app
}

/** Starts the app with the panel on `route`, in a session that has no repository of its own, and no session list beside it. */
export async function startAt(route: Route, options: Options = {}) {
  const app = await start({ closed: true, sessions: [CHAT], ...options })
  app.emit("open", { sessionID: CHAT.id, route })
  return app
}

export type App = Awaited<ReturnType<typeof start>>

/** Waits for `check` to give something, for two seconds at most. */
export async function until<T>(check: () => T, what = "it", now?: () => string | undefined): Promise<NonNullable<Exclude<T, false>>> {
  const end = Date.now() + 2_000
  for (;;) {
    const value = check()
    if (value) return value as NonNullable<Exclude<T, false>>
    if (Date.now() > end) throw new Error(`Waited for ${what}, which never came.${now ? ` On screen:\n${now()}` : ""}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/** Lets everything the panel has under way finish. */
export const settled = () => new Promise((resolve) => setTimeout(resolve, 60))
