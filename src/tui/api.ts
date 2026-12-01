import { spawn } from "node:child_process"
import type { Context } from "@opencode/plugin/tui/context"
import { GitHubApp, errorMessage } from "../rpc"
import type { Item, ItemRef, MergeMethod, PromptIntent, SessionMode, StartIntent } from "../shared/types"
import { resilient } from "../shared/resilient"

export const gh = (context: Context) => resilient(() => context.client.rpc(GitHubApp))

export function openUrl(url: string) {
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open"
  try {
    spawn(command, [url], { detached: true, stdio: "ignore" }).unref()
  } catch {}
}

export function fail(context: Context, title: string, error: unknown) {
  context.ui.toast.show({ title, message: errorMessage(error), variant: "error", duration: 8000 })
}

/** The routed session and its folder, if any. */
export async function currentSession(context: Context) {
  const route = context.ui.router.current()
  const sessionID = route.type === "session" ? route.sessionID : route.type === "plugin" ? (route.data?.from as string | undefined) : undefined
  if (!sessionID) return undefined
  if (!context.data.session.get(sessionID)) await context.data.session.sync(sessionID).catch(() => undefined)
  const directory = context.data.session.get(sessionID)?.location.directory as string | undefined
  return directory ? { sessionID, directory } : undefined
}

export function goToSession(context: Context, sessionID: string) {
  if (context.ui.tabs.enabled()) context.ui.tabs.focus(sessionID)
  context.ui.router.navigate({ type: "session", sessionID })
}

export async function pickMode(context: Context, intent: StartIntent): Promise<SessionMode | undefined> {
  const settings = await gh(context)
    .settings({})
    .catch(() => undefined)
  return context.ui.dialog.select<SessionMode>({
    title: "Session mode",
    current: intent === "review" ? "plan" : (settings?.sessionAgent ?? "build"),
    options: [
      { title: "Interactive", value: "build", description: "Works with you, asks when unsure" },
      { title: "Plan", value: "plan", description: "Proposes a plan first, makes no edits" },
      { title: "Autopilot", value: "autopilot", description: "Works on its own until the task is done" },
    ],
  })
}

/**
 * Starts a session for an issue or a pull request in its own worktree, cloning the repository first when it isn't on
 * this machine, then opens the session. Nothing runs until the user says so: the terminal cannot put the prompt in
 * its message box, so it asks before sending it.
 */
export async function startSession(
  context: Context,
  item: ItemRef & { kind: "issue" | "pull"; title?: string },
  intent: StartIntent = "work",
  agent?: SessionMode,
) {
  const mode = agent ?? (await pickMode(context, intent))
  if (!mode) return
  const client = gh(context)
  try {
    const found = await client.resolveRepo({ repo: item.repo })
    let directory = found.directory
    if (!directory) {
      const clone = await context.ui.dialog.confirm({
        title: `Clone ${item.repo}?`,
        message: `It isn't cloned on this machine yet. Clone it into ${found.cloneTarget}?`,
        label: { confirm: "Clone", cancel: "Cancel" },
      })
      if (!clone) return
      context.ui.toast.show({ message: `Cloning ${item.repo}… this can take a few minutes`, duration: 60_000 })
      directory = (await client.cloneRepo({ repo: item.repo })).directory
    }
    context.ui.toast.show({
      message: item.kind === "pull" ? `Checking out #${item.number} in a new worktree…` : `Creating a worktree for #${item.number}…`,
      duration: 30_000,
    })
    const result = await client.start(
      { repo: item.repo, number: item.number, kind: item.kind, intent, agent: mode },
      { location: { directory: directory! } },
    )
    if (!result.sessionID) return
    const preview = result.prompt.length > 600 ? `${result.prompt.slice(0, 600)}…` : result.prompt
    const send = await context.ui.dialog.confirm({
      title: "Send the prompt to the agent now?",
      message: `The session is ready on branch ${result.branch}. Not now leaves it waiting for your own message.\n\n${preview}`,
      label: { confirm: "Send", cancel: "Not now" },
    })
    if (send) await client.send({ sessionID: result.sessionID, text: result.prompt })
    context.ui.toast.show({
      title: send ? "Sent to the agent" : result.reused ? "Using the existing worktree" : "Session ready",
      message: `Branch ${result.branch}`,
      variant: "success",
    })
    goToSession(context, result.sessionID)
  } catch (error) {
    fail(context, "Couldn't start the session", error)
  }
}

/** Sends an agent prompt about a pull request to its session, or starts one. */
export async function sendPrompt(
  context: Context,
  ref: ItemRef,
  intent: PromptIntent,
  target: { sessionID: string; directory: string } | undefined,
) {
  if (!target) return startSession(context, { ...ref, kind: "pull" }, intent === "review" ? "review" : "work")
  try {
    const { prompt } = await gh(context).prompt({ ...ref, intent, directory: target.directory })
    await gh(context).send({ sessionID: target.sessionID, text: prompt })
    context.ui.toast.show({ message: "Sent to the agent", variant: "success" })
    goToSession(context, target.sessionID)
  } catch (error) {
    fail(context, "Couldn't send the prompt", error)
  }
}

export async function mergeFlow(context: Context, ref: ItemRef) {
  try {
    const pull = await gh(context).pull(ref)
    const methods = (["squash", "merge", "rebase"] as const).filter((method) => pull.mergeMethods[method])
    const labels: Record<MergeMethod, string> = { squash: "Squash and merge", merge: "Create a merge commit", rebase: "Rebase and merge" }
    const choice = await context.ui.dialog.select<{ method: MergeMethod; auto: boolean }>({
      title: `Merge #${pull.number} · ${pull.mergeStateStatus.toLowerCase()}`,
      options: [
        ...methods.map((method) => ({ title: labels[method], value: { method, auto: false } })),
        ...methods.map((method) => ({ title: `${labels[method]} when ready`, value: { method, auto: true }, category: "Auto-merge" })),
      ],
    })
    if (!choice) return
    const confirmed = await context.ui.dialog.confirm({
      title: choice.auto ? "Enable auto-merge?" : `Merge #${pull.number}?`,
      message: pull.title,
      label: { confirm: choice.auto ? "Enable" : "Merge" },
    })
    if (!confirmed) return
    const result = await gh(context).merge({ ...ref, method: choice.method, auto: choice.auto })
    context.ui.toast.show({ title: result.merged ? `Merged #${ref.number}` : "Auto-merge on", message: result.message, variant: "success" })
  } catch (error) {
    fail(context, "Couldn't merge", error)
  }
}

export async function createPullFlow(context: Context, directory: string) {
  try {
    context.ui.toast.show({ message: "Writing a title and description from your commits…", duration: 30_000 })
    const draft = await gh(context).draftPull({ directory })
    const title = await context.ui.dialog.prompt({
      title: `Pull request: ${draft.branch} → ${draft.base}`,
      description: draft.body.slice(0, 600),
      value: draft.title,
    })
    if (!title?.trim()) return
    const kind = await context.ui.dialog.select<"ready" | "draft">({
      title: "Open the pull request",
      options: [
        { title: "Ready for review", value: "ready" },
        { title: "Draft", value: "draft" },
      ],
    })
    if (!kind) return
    const created = await gh(context).createPull({ directory, title, body: draft.body, base: draft.base, draft: kind === "draft" })
    context.ui.toast.show({ title: `Opened #${created.number}`, message: created.url, variant: "success" })
    return created
  } catch (error) {
    fail(context, "Couldn't create the pull request", error)
  }
}

export async function agentMergeFlow(context: Context, ref: ItemRef, target: { sessionID: string; directory: string } | undefined) {
  try {
    const { jobs } = await gh(context).agentMergeJobs({})
    const existing = jobs.find((job) => job.repo === ref.repo && job.number === ref.number)
    if (existing) {
      const off = await context.ui.dialog.confirm({
        title: `Agent Merge is ${existing.status}`,
        message: `${existing.detail}\n\nTurn it off?`,
        label: { confirm: "Turn off", cancel: "Keep" },
      })
      if (off) {
        await gh(context).stopAgentMerge(ref)
        context.ui.toast.show({ message: "Agent Merge is off" })
      }
      return
    }
    if (!target) {
      context.ui.toast.show({
        title: "Agent Merge needs a session",
        message: "Start a session from this pull request first: Agent Merge sends fixes through its agent.",
        variant: "warning",
      })
      return
    }
    const merge = await context.ui.dialog.select<boolean>({
      title: "Agent Merge: fix failing checks and review feedback, then…",
      options: [
        { title: "Merge when everything passes", value: true },
        { title: "Stop when it's ready to merge", value: false },
      ],
    })
    if (merge === undefined) return
    const job = await gh(context).agentMerge({ ...ref, ...target, merge })
    context.ui.toast.show({ title: "Agent Merge is on", message: job.detail, variant: "success" })
  } catch (error) {
    fail(context, "Agent Merge failed", error)
  }
}

export function itemTitle(item: Item) {
  return `#${item.number} ${item.title}`
}
