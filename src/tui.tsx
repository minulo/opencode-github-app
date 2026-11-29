/** @jsxImportSource @opentui/solid */
import { Show } from "solid-js"
import { Plugin } from "@opencode/plugin/tui"
import type { Context } from "@opencode/plugin/tui/context"
import type { Item } from "./shared/types"
import { itemKey } from "./shared/types"
import { agentMergeFlow, createPullFlow, currentSession, fail, gh, mergeFlow, startSession } from "./tui/api"
import { PullPage } from "./tui/pull"
import { SessionPanel, Sidebar } from "./tui/session"
import { WorkPage } from "./tui/work"

const PANEL = "github-app.pr"

function parseItem(text: string) {
  const url = text.match(/github\.com\/([^/\s]+\/[^/\s]+)\/(?:issues|pull)\/(\d+)/)
  if (url) return { repo: url[1], number: Number(url[2]) }
  const full = text.match(/([\w.-]+\/[\w.-]+)#(\d+)/)
  if (full) return { repo: full[1], number: Number(full[2]) }
  const number = text.match(/#?(\d+)/)
  return number ? { repo: undefined, number: Number(number[1]) } : undefined
}

async function sessionPull(context: Context) {
  const session = await currentSession(context)
  if (!session) {
    context.ui.toast.show({ message: "Open a session first: this works on the session's branch" })
    return undefined
  }
  const status = await gh(context).branch({ directory: session.directory, refresh: true })
  if (!status.pull) {
    context.ui.toast.show({
      message: status.repo ? `${status.branch ?? "This branch"} has no pull request: run /create-pr` : "This session's folder isn't a GitHub repository",
    })
    return undefined
  }
  return { session, status, pull: status.pull }
}

/** Issues or pull requests to pick from: yours, then the current repository's. */
async function choices(context: Context, kind: "issue" | "pull", reviewsFirst: boolean) {
  const session = await currentSession(context)
  const [inbox, repo] = await Promise.all([
    gh(context).inbox({}),
    session ? gh(context).repository({ directory: session.directory }).catch(() => undefined) : undefined,
  ])
  const seen = new Set<string>()
  const option = (item: Item, category: string) => {
    if (seen.has(itemKey(item))) return []
    seen.add(itemKey(item))
    return [{ title: `#${item.number} ${item.title}`, value: item, description: item.repo, category }]
  }
  if (kind === "issue")
    return [
      ...inbox.issues.flatMap((item) => option(item, "Assigned to you")),
      ...(repo?.issues ?? []).flatMap((item) => option(item, repo!.repo)),
    ]
  const groups = [
    ["Review requests", inbox.reviewRequests],
    ["Your pull requests", inbox.pulls],
  ] as const
  return [
    ...(reviewsFirst ? groups : [...groups].reverse()).flatMap(([name, items]) => items.flatMap((item) => option(item, name))),
    ...(repo?.pulls ?? []).flatMap((item) => option(item, repo!.repo)),
  ]
}

async function pickAndStart(context: Context, kind: "issue" | "pull", intent: "work" | "review", argument?: string) {
  try {
    const parsed = argument?.trim() ? parseItem(argument) : undefined
    if (parsed) {
      const session = await currentSession(context)
      const repo = parsed.repo ?? (session ? (await gh(context).branch({ directory: session.directory })).repo : undefined)
      if (!repo) return context.ui.toast.show({ message: "Use owner/repo#number outside a GitHub session", variant: "warning" })
      return startSession(context, { repo, number: parsed.number, kind }, intent, intent === "review" ? "plan" : undefined)
    }
    context.ui.toast.show({ message: "Loading your GitHub work…" })
    const options = await choices(context, kind, intent === "review")
    if (!options.length) return context.ui.toast.show({ message: kind === "issue" ? "No issues to pick from" : "No pull requests to pick from" })
    const item = await context.ui.dialog.select<Item>({
      title: kind === "issue" ? "Start a session from an issue" : intent === "review" ? "Review a pull request with the agent" : "Start a session from a pull request",
      placeholder: "Search by title, number or repository",
      options,
    })
    if (item) await startSession(context, { ...item, kind }, intent, intent === "review" ? "plan" : undefined)
  } catch (error) {
    fail(context, "Couldn't load your GitHub work", error)
  }
}

export default Plugin.define({
  id: "github-app.tui",
  setup(context) {
    const route = () => context.ui.router.current()
    const fromSession = () => (route().type === "session" ? (route() as { sessionID: string }).sessionID : undefined)

    const unregisterWork = context.ui.router.register({
      name: "work",
      render: ({ data }) => <WorkPage from={data?.from as string | undefined} directory={data?.directory as string | undefined} />,
    })
    const unregisterPull = context.ui.router.register({
      name: "pr",
      render: ({ data }) => (
        <Show when={data?.repo && data?.number} fallback={<text>No pull request selected</text>}>
          <PullPage repo={String(data!.repo)} number={Number(data!.number)} from={data?.from as string | undefined} />
        </Show>
      ),
    })

    const openWork = async () => {
      const session = await currentSession(context)
      context.ui.router.navigate({
        type: "plugin",
        name: "work",
        data: { from: fromSession(), directory: session?.directory ?? (context.location ?? context.data.location.default()).directory },
      })
    }

    const unslotSidebar = context.ui.slot({
      append: "sidebar.content",
      render: (input) => <Sidebar sessionID={input.sessionID} />,
    })
    const unslotPanel = context.ui.slot({
      append: "session.panel",
      render: (panel) => (
        <Show when={panel.name === PANEL}>
          <SessionPanel panel={panel} />
        </Show>
      ),
    })

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "github-app.work",
          title: "GitHub: My Work",
          description: "Your pull requests, review requests and assigned issues",
          group: "GitHub",
          palette: true,
          suggested: true,
          slash: { name: "work" },
          run: () => void openWork(),
        },
        {
          id: "github-app.pr",
          title: "GitHub: Pull request for this branch",
          group: "GitHub",
          palette: true,
          slash: { name: "pr" },
          run: () => {
            if (route().type === "session" && context.ui.panel.open(PANEL)) return
            context.ui.toast.show({ message: "Open a session first, or use /work to browse pull requests" })
          },
        },
        {
          id: "github-app.issue",
          title: "GitHub: Start a session from an issue",
          group: "GitHub",
          palette: true,
          slash: { name: "issue", arguments: true },
          run: (input) => void pickAndStart(context, "issue", "work", input),
        },
        {
          id: "github-app.new-pr-session",
          title: "GitHub: Start a session from a pull request",
          group: "GitHub",
          palette: true,
          slash: { name: "pr-session", arguments: true },
          run: (input) => void pickAndStart(context, "pull", "work", input),
        },
        {
          id: "github-app.review",
          title: "GitHub: Review a pull request with the agent",
          group: "GitHub",
          palette: true,
          slash: { name: "review-pr", arguments: true },
          run: (input) => void pickAndStart(context, "pull", "review", input),
        },
        {
          id: "github-app.create-pr",
          title: "GitHub: Create pull request",
          group: "GitHub",
          palette: true,
          slash: { name: "create-pr" },
          run: async () => {
            const session = await currentSession(context)
            if (!session) return context.ui.toast.show({ message: "Open a session first" })
            const created = await createPullFlow(context, session.directory)
            if (created)
              context.ui.router.navigate({ type: "plugin", name: "pr", data: { repo: created.repo, number: created.number, from: session.sessionID } })
          },
        },
        {
          id: "github-app.merge",
          title: "GitHub: Merge this branch's pull request",
          group: "GitHub",
          palette: true,
          slash: { name: "merge-pr" },
          run: async () => {
            const found = await sessionPull(context).catch((error) => void fail(context, "Couldn't find the pull request", error))
            if (found) await mergeFlow(context, found.pull)
          },
        },
        {
          id: "github-app.agent-merge",
          title: "GitHub: Agent Merge for this branch",
          group: "GitHub",
          palette: true,
          slash: { name: "agent-merge" },
          run: async () => {
            const found = await sessionPull(context).catch((error) => void fail(context, "Couldn't find the pull request", error))
            if (found) await agentMergeFlow(context, found.pull, found.session)
          },
        },
      ],
    }))

    const offJobs = gh(context).events.on("agentMerge", (event) => {
      const job = event.data.job
      if (job.status !== "merged" && job.status !== "blocked") return
      const title = job.status === "merged" ? `Merged #${job.number}` : `Agent Merge needs attention on #${job.number}`
      context.ui.toast.show({ title, message: job.status === "merged" ? job.title : job.detail, variant: job.status === "merged" ? "success" : "error", sessionID: job.sessionID })
      void context.attention.notify({ title, message: job.detail, notification: { when: "blurred" }, sound: { name: job.status === "merged" ? "done" : "error" } })
    })

    return () => {
      offJobs()
      unregisterWork()
      unregisterPull()
      unslotSidebar()
      unslotPanel()
    }
  },
})
