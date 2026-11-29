import { createMemo, createSignal, Match, onCleanup, Show, Switch } from "solid-js"
import {
  Command,
  ComposerPill,
  MenuItem,
  Panel,
  SettingsPage,
  Style,
  TitlebarItem,
  usePlugin,
  type ComposerPillRow,
  type MountedSession,
  type PanelTab,
  type Plugin,
} from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { IssueSummary, Item, ItemRef, PullSummary } from "../shared/types"
import { itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS, agentMergeTone, checkLabel, reviewLabel } from "../shared/format"
import type { definition } from "./definition"
import { agentMergeFor, createPull, mergePull, sendPrompt, startSession, type StartItem } from "./actions"
import { IssueView } from "./issue"
import { PullView } from "./pull"
import { SettingsView } from "./settings"
import { createState, parseTabId, useState, type Ctx } from "./state"
import { WorkView } from "./work"
import css from "./style.css?inline"

type View = { kind: "work" } | ({ kind: "pull" | "issue" } & ItemRef)

const ACTIVE = new Set(["watching", "fixing", "waiting-review", "ready", "merging", "blocked"])

function tabLabel(ctx: Ctx, state: ReturnType<typeof useState>, id: string) {
  const icon = () => (id === "work" ? "github" : id.startsWith("pr/") ? ctx.icons.pull : ctx.icons.issue)
  const title = () => (id === "work" ? "My Work" : (state.titles[id] ?? `#${parseTabId(id)?.number ?? ""}`))
  return () => (
    <span class="gha-tab-label">
      <ctx.ui.Icon name={icon()} size="small" />
      <span class="gha-ellipsis">{title()}</span>
    </span>
  )
}

function open(state: ReturnType<typeof useState>, item: { kind?: "pull" | "issue"; repo: string; number: number }, session?: MountedSession) {
  if (item.kind === "issue") state.openIssue(item, session)
  else state.openPull(item, session)
}

function PanelContent(props: { tab: PanelTab; session: MountedSession }) {
  const state = useState()
  const ref = createMemo(() => parseTabId(props.tab.id))
  return (
    <Switch>
      <Match when={props.tab.id === "work"}>
        <WorkView session={props.session} onOpen={(item) => open(state, item, props.session)} />
      </Match>
      <Match when={ref()?.kind === "pull" && ref()}>
        {(value) => (
          <Show when={itemKey(value())} keyed>
            <PullView ref={value()} session={props.session} />
          </Show>
        )}
      </Match>
      <Match when={ref()?.kind === "issue" && ref()}>
        {(value) => (
          <Show when={itemKey(value())} keyed>
            <IssueView ref={value()} />
          </Show>
        )}
      </Match>
    </Switch>
  )
}

function Browser(props: { stack: () => View[]; back: () => void; push: (view: View) => void; onDispose: () => void }) {
  const ctx = usePlugin<typeof definition>()
  onCleanup(props.onDispose)
  const view = () => props.stack().at(-1)!
  return (
    <ctx.ui.Dialog title="GitHub" size="x-large">
      <div class="gha-browser">
        <Show when={props.stack().length > 1}>
          <div class="gha-browser-nav">
            <ctx.ui.Button variant="ghost" size="small" icon="arrow-left" onClick={props.back}>
              Back
            </ctx.ui.Button>
          </div>
        </Show>
        <Switch>
          <Match when={view().kind === "work"}>
            <WorkView onOpen={(item) => props.push({ kind: item.kind === "issue" ? "issue" : "pull", repo: item.repo, number: item.number })} />
          </Match>
          <Match when={view().kind === "pull" && (view() as ItemRef)}>
            {(value) => (
              <Show when={itemKey(value())} keyed>
                <PullView ref={value()} />
              </Show>
            )}
          </Match>
          <Match when={view().kind === "issue" && (view() as ItemRef)}>
            {(value) => (
              <Show when={itemKey(value())} keyed>
                <IssueView ref={value()} />
              </Show>
            )}
          </Match>
        </Switch>
      </div>
    </ctx.ui.Dialog>
  )
}

function parseItemArgument(text: string) {
  const url = text.match(/github\.com\/([^/\s]+\/[^/\s]+)\/(?:issues|pull)\/(\d+)/)
  if (url) return { repo: url[1], number: Number(url[2]) }
  const full = text.match(/([\w.-]+\/[\w.-]+)#(\d+)/)
  if (full) return { repo: full[1], number: Number(full[2]) }
  const number = text.match(/#?(\d+)/)
  return number ? { repo: undefined, number: Number(number[1]) } : undefined
}

export const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const state = createState(ctx)
  ctx.add(Style, css)

  const [stack, setStack] = createSignal<View[]>([])
  let browser: { close(): void } | undefined
  state.closeBrowser = () => browser?.close()
  state.fallback = (view) => {
    if (browser) return setStack((list) => [...list, view])
    setStack([view])
    browser = ctx.dialogs.open(() => (
      <Browser
        stack={stack}
        back={() => setStack((list) => list.slice(0, -1))}
        push={(next) => setStack((list) => [...list, next])}
        onDispose={() => {
          browser = undefined
        }}
      />
    ))
  }

  const session = () => ctx.sessions.current()
  const toggleWork = () => {
    const current = session()
    if (!current) return state.fallback?.({ kind: "work" })
    ctx.layout.toggle(`${ctx.id}:work`, current)
  }

  const tabs = new Map<string, PanelTab>()
  const tabFor = (id: string): PanelTab => {
    const existing = tabs.get(id)
    if (existing) return existing
    const tab: PanelTab = {
      id,
      get title() {
        return id === "work" ? "My Work" : (state.titles[id] ?? `#${parseTabId(id)?.number ?? ""}`)
      },
      label: tabLabel(ctx, state, id),
      closable: "hover",
    }
    tabs.set(id, tab)
    return tab
  }

  ctx.add(Panel, {
    id: "github",
    region: "side",
    wide: true,
    mobile: { title: "GitHub", order: 60, kind: "menu", icon: "github" },
    list: (input) => input.open.filter((id) => id === "work" || !!parseTabId(id)).map(tabFor),
    render: (props) => <PanelContent tab={props.tab} session={props.session} />,
    closed: (input) => ({ title: input.tab.title, icon: "github", data: input.tab.id }),
    restore: (input) => ctx.layout.open(`${ctx.id}:${input.data ?? input.id}`, input.session, { tab: "select" }),
  })

  ctx.add(TitlebarItem, (): TitlebarItem => {
    const reviews = state.inbox()?.reviewRequests.length ?? 0
    const current = session()
    return {
      id: "work",
      label: reviews ? `My Work · ${reviews} review${reviews === 1 ? "" : "s"}` : "My Work",
      title: "GitHub: My Work",
      icon: "github",
      pressed: current ? ctx.layout.state(`${ctx.id}:work`, current) === "visible" : false,
      run: toggleWork,
    }
  })

  ctx.add(ComposerPill, {
    id: "pull",
    order: 10,
    show: (input) => {
      const directory = input.session.directory
      const status = state.branch(directory)
      if (!status?.repo || !status.branch || status.branch === status.defaultBranch) return undefined
      const target = { sessionID: input.session.id, directory }
      const pull = status.pull
      if (!pull) {
        return {
          label: "Create pull request",
          icon: ctx.icons.pull,
          title: `${status.branch} has no pull request yet`,
          run: () => createPull(ctx, directory),
        }
      }
      const job = state.jobs[itemKey(pull)] ?? status.agentMerge
      const active = !!job && ACTIVE.has(job.status)
      const tone = active
        ? agentMergeTone(job!)
        : pull.checks === "failure"
          ? "danger"
          : pull.checks === "pending"
            ? "warning"
            : pull.checks === "success"
              ? "success"
              : undefined
      const rows: ComposerPillRow[] = [
        {
          id: "open",
          label: "Open pull request",
          icon: "review",
          detail: reviewLabel(pull.reviewDecision) || undefined,
          run: () => state.openPull(pull, input.session),
        },
      ]
      if (pull.checksSummary.failed > 0)
        rows.push({
          id: "fix",
          label: "Fix failing checks",
          icon: "circle-x",
          tone: "danger",
          detail: `${pull.checksSummary.failed} failing`,
          run: () => void sendPrompt(ctx, pull, "fix-checks", target),
        })
      if (pull.reviewDecision === "CHANGES_REQUESTED" || pull.comments > 0)
        rows.push({
          id: "feedback",
          label: "Address review feedback",
          icon: "comment",
          run: () => void sendPrompt(ctx, pull, "address-feedback", target),
        })
      rows.push(
        {
          id: "agent-merge",
          label: active ? `Agent Merge: ${AGENT_MERGE_LABELS[job!.status]}` : "Turn on Agent Merge…",
          icon: ctx.icons.agent,
          tone: active ? agentMergeTone(job!) : undefined,
          detail: active ? job!.detail : undefined,
          run: () => agentMergeFor(ctx, pull, target),
        },
        { id: "merge", label: "Merge…", icon: ctx.icons.merged, run: () => mergePull(ctx, pull) },
        { id: "github", label: "Open on GitHub", icon: "square-arrow-top-right", run: () => ctx.system.openExternal(pull.url) },
        { id: "refresh", label: "Refresh", icon: "refresh", run: () => void state.loadBranch(directory, true) },
      )
      return {
        label: active ? `#${pull.number} · ${AGENT_MERGE_LABELS[job!.status]}` : `#${pull.number} · ${checkLabel(pull.checks, pull.checksSummary)}`,
        icon: active ? (job!.status === "fixing" || job!.status === "merging" ? ctx.icons.working : ctx.icons.agent) : pull.isDraft ? ctx.icons.draft : ctx.icons.pull,
        tone,
        title: `${pull.repo}#${pull.number}: ${pull.title}`,
        rows,
      }
    },
  })

  const requireSession = () => {
    const current = session()
    if (!current) ctx.toast.show({ title: "Open a session first", description: "This command works on the session's branch." })
    return current
  }

  const branchPull = async () => {
    const current = requireSession()
    if (!current) return undefined
    await state.loadBranch(current.directory, true)
    const status = state.branches[current.directory]
    if (status?.pull) return { session: current, pull: status.pull }
    if (status?.branch && status.branch !== status.defaultBranch) {
      ctx.toast.show({
        title: `${status.branch} has no pull request`,
        actions: [{ label: "Create one", run: () => createPull(ctx, current.directory) }],
      })
    } else {
      ctx.toast.show({ title: "No pull request", description: status?.error ?? "This session isn't on a feature branch of a GitHub repository." })
    }
    return undefined
  }

  const ensureInbox = async () => {
    if (state.inbox()) return state.inbox()!
    const progress = ctx.toast.show({ variant: "loading", title: "Loading your GitHub work…", persistent: true })
    await state.loadInbox()
    progress.dismiss()
    return state.inbox()
  }

  const repoItems = async () => {
    const current = session()
    if (!current) return undefined
    if (!state.repos[current.directory]) await state.loadRepo(current.directory)
    const value = state.repos[current.directory]
    return value && "repo" in value ? value : undefined
  }

  const pickItem = async (kind: "issue" | "pull", intent: "work" | "review") => {
    const [inbox, repo] = await Promise.all([ensureInbox(), repoItems()])
    if (!inbox) return ctx.toast.show({ variant: "error", title: "Couldn't load your GitHub work", description: state.inboxError() })
    const seen = new Set<string>()
    const option = (item: Item, group: string) => {
      const key = itemKey(item)
      if (seen.has(key)) return []
      seen.add(key)
      return [{ title: `#${item.number} ${item.title}`, description: item.repo, value: item as Item, group }]
    }
    const options =
      kind === "issue"
        ? [
            ...inbox.issues.flatMap((item) => option(item, "Assigned to you")),
            ...(repo?.issues ?? []).flatMap((item: IssueSummary) => option(item, repo!.repo)),
          ]
        : [
            ...inbox.reviewRequests.flatMap((item) => option(item, "Review requests")),
            ...inbox.pulls.flatMap((item) => option(item, "Your pull requests")),
            ...(repo?.pulls ?? []).flatMap((item: PullSummary) => option(item, repo!.repo)),
          ]
    const picked = await ctx.dialogs.select({
      title: kind === "issue" ? "Start a session from an issue" : intent === "review" ? "Review a pull request with the agent" : "Start a session from a pull request",
      placeholder: "Search by title, number, or repository",
      options,
    })
    if (picked) startSession(ctx, { ...picked, kind }, kind === "pull" ? intent : undefined)
  }

  const startFromArgument = async (kind: "issue" | "pull", text: string) => {
    const parsed = parseItemArgument(text)
    if (!parsed) return false
    const repo = parsed.repo ?? (session() ? state.branches[session()!.directory]?.repo : undefined)
    if (!repo) {
      ctx.toast.show({ variant: "error", title: "Which repository?", description: "Use owner/repo#number outside a GitHub session." })
      return true
    }
    try {
      const detail = kind === "issue" ? await state.gh().issue({ repo, number: parsed.number }) : await state.gh().pull({ repo, number: parsed.number })
      startSession(ctx, { repo, number: parsed.number, kind, title: detail.title } satisfies StartItem)
    } catch (error) {
      ctx.toast.show({ variant: "error", title: `Couldn't find ${repo}#${parsed.number}`, description: errorMessage(error) })
    }
    return true
  }

  ctx.add(Command, (): Command => ({
    id: "work",
    title: "GitHub: My Work",
    description: "Your pull requests, review requests and assigned issues",
    keywords: "github inbox pull requests issues reviews copilot",
    group: "GitHub",
    slash: { name: "work" },
    featured: true,
    run: toggleWork,
  }))
  ctx.add(Command, (): Command => ({
    id: "pull",
    title: "GitHub: Open this branch's pull request",
    keywords: "github pr review checks ci",
    group: "GitHub",
    slash: { name: "pr" },
    enabled: !!session(),
    run: async () => {
      const found = await branchPull()
      if (found) state.openPull(found.pull, found.session)
    },
  }))
  ctx.add(Command, (): Command => ({
    id: "create-pull",
    title: "GitHub: Create pull request",
    keywords: "github pr open push",
    group: "GitHub",
    slash: { name: "create-pr" },
    enabled: !!session(),
    run: () => {
      const current = requireSession()
      if (current) createPull(ctx, current.directory)
    },
  }))
  ctx.add(Command, (): Command => ({
    id: "issue",
    title: "GitHub: Start a session from an issue…",
    keywords: "github issue worktree branch new session",
    group: "GitHub",
    slash: { name: "issue", arguments: true },
    run: async (input) => {
      if (input?.trim() && (await startFromArgument("issue", input))) return
      await pickItem("issue", "work")
    },
  }))
  ctx.add(Command, (): Command => ({
    id: "pull-session",
    title: "GitHub: Start a session from a pull request…",
    keywords: "github pr checkout worktree new session",
    group: "GitHub",
    slash: { name: "pr-session", arguments: true },
    run: async (input) => {
      if (input?.trim() && (await startFromArgument("pull", input))) return
      await pickItem("pull", "work")
    },
  }))
  ctx.add(Command, (): Command => ({
    id: "review",
    title: "GitHub: Review a pull request with the agent…",
    keywords: "github code review pr agent",
    group: "GitHub",
    slash: { name: "review-pr" },
    run: () => void pickItem("pull", "review"),
  }))
  ctx.add(Command, (): Command => ({
    id: "fix-checks",
    title: "GitHub: Fix this branch's failing checks",
    keywords: "github ci actions failing tests",
    group: "GitHub",
    enabled: !!session(),
    run: async () => {
      const found = await branchPull()
      if (found) void sendPrompt(ctx, found.pull, "fix-checks", { sessionID: found.session.id, directory: found.session.directory })
    },
  }))
  ctx.add(Command, (): Command => ({
    id: "address-feedback",
    title: "GitHub: Address review feedback on this branch",
    keywords: "github review comments changes requested",
    group: "GitHub",
    enabled: !!session(),
    run: async () => {
      const found = await branchPull()
      if (found) void sendPrompt(ctx, found.pull, "address-feedback", { sessionID: found.session.id, directory: found.session.directory })
    },
  }))
  ctx.add(Command, (): Command => ({
    id: "agent-merge",
    title: "GitHub: Agent Merge for this branch…",
    keywords: "github auto merge ci green land",
    group: "GitHub",
    enabled: !!session(),
    run: async () => {
      const found = await branchPull()
      if (found) agentMergeFor(ctx, found.pull, { sessionID: found.session.id, directory: found.session.directory })
    },
  }))
  ctx.add(Command, (): Command => ({
    id: "merge",
    title: "GitHub: Merge this branch's pull request…",
    keywords: "github merge squash rebase",
    group: "GitHub",
    enabled: !!session(),
    run: async () => {
      const found = await branchPull()
      if (found) mergePull(ctx, found.pull)
    },
  }))
  ctx.add(Command, (): Command => ({
    id: "settings",
    title: "GitHub: Settings",
    group: "GitHub",
    run: () => ctx.layout.settings("github-app"),
  }))

  ctx.add(MenuItem, () => {
    const current = session()
    const reviews = state.inbox()?.reviewRequests.length
    return {
      menu: "session.panel" as const,
      id: "work",
      title: "My Work",
      icon: "github" as const,
      keybind: `${ctx.id}.work`,
      description: reviews ? `${reviews} reviews` : undefined,
      opened: !!current && ctx.layout.state(`${ctx.id}:work`, current) !== "closed",
      order: 40,
      run: () => {
        const value = session()
        if (value) ctx.layout.open(`${ctx.id}:work`, value, { tab: "select" })
      },
    }
  })
  ctx.add(MenuItem, () => {
    const current = session()
    const pull = current ? state.branches[current.directory]?.pull : undefined
    if (!pull) return undefined
    return {
      menu: "session.panel" as const,
      id: "pull",
      title: `Pull request #${pull.number}`,
      icon: ctx.icons.pull,
      description: checkLabel(pull.checks, pull.checksSummary),
      opened: !!current && ctx.layout.state(`${ctx.id}:pr/${pull.repo}/${pull.number}`, current) !== "closed",
      order: 41,
      run: () => state.openPull(pull, session()),
    }
  })

  ctx.add(SettingsPage, {
    id: "github-app",
    icon: "github",
    get title() {
      return "GitHub"
    },
    get entries() {
      return [
        { id: "github-app-gh", title: "GitHub CLI connection", keywords: "gh auth login" },
        { id: "github-app-mode", title: "Default session mode", keywords: "agent autopilot plan interactive" },
        { id: "github-app-roots", title: "Where to look for clones", keywords: "repositories folders checkout" },
        { id: "github-app-method", title: "Agent Merge method", keywords: "squash rebase merge" },
      ]
    },
    render: () => <SettingsView />,
  })

  const warm = setTimeout(() => void state.loadInbox(), 4_000)
  const refresh = setInterval(() => {
    if (state.inbox()) void state.loadInbox()
  }, 5 * 60_000)
  onCleanup(() => {
    clearTimeout(warm)
    clearInterval(refresh)
  })
}

export type { Ctx }
