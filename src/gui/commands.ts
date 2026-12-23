import { errorMessage } from "../shared/errors"
import type { Item } from "../shared/types"
import { itemKey } from "../shared/types"
import { agentMergeFor, createPull, mergePull, sendPrompt, startSession } from "./actions"
import { app, services } from "./kit"
import { useState } from "./state"

/** Reads what comes after a slash command: an address on github.com, `owner/name#12`, or a number. */
export function parseItemArgument(text: string): { repo?: string; number: number } | undefined {
  const url = text.match(/github\.com\/([^/\s]+\/[^/\s]+)\/(?:issues|pull)\/(\d+)/)
  if (url) return { repo: url[1], number: Number(url[2]) }
  const full = text.match(/([\w.-]+\/[\w.-]+)#(\d+)/)
  if (full) return { repo: full[1], number: Number(full[2]) }
  const number = text.match(/#?(\d+)/)
  return number ? { number: Number(number[1]) } : undefined
}

/** The pull request of the branch the session on screen works on. Says what is missing when there is none. */
async function branchPull() {
  const state = useState()
  const { Sessions, Toast } = services()
  const session = Sessions.Routed()
  if (!session) {
    Toast.Show({ title: "Open a session first", description: "This command works on the session's branch." })
    return undefined
  }
  const { id: sessionID, directory } = session
  await state.loadBranch(directory, true)
  const status = state.branches.get(directory)
  if (status?.pull) return { target: { sessionID, directory }, pull: status.pull }
  if (status?.branch && status.branch !== status.defaultBranch)
    Toast.Show({ title: `${status.branch} has no pull request`, actions: [{ label: "Create one", run: () => createPull(directory) }] })
  else Toast.Show({ title: "No pull request", description: status?.error ?? "This session isn't on a feature branch of a GitHub repository." })
  return undefined
}

async function ensureInbox() {
  const state = useState()
  if (state.inbox()) return state.inbox()
  const progress = services().Toast.Show({ variant: "loading", title: "Loading your GitHub work…", persistent: true })
  await state.loadInbox()
  progress.Dismiss()
  return state.inbox()
}

/** The open issues and pull requests of the repository the session on screen works in. */
async function repoItems() {
  const state = useState()
  const directory = services().Sessions.Routed()?.directory
  if (!directory) return undefined
  if (!state.repos.get(directory)) await state.loadRepo(directory)
  const value = state.repos.get(directory)
  return value && "repo" in value ? value : undefined
}

/** Asks for an issue or a pull request, and opens the form that starts a session from it. */
async function pickItem(kind: "issue" | "pull", intent: "work" | "review") {
  const { Dialog, Toast } = services()
  const [inbox, repo] = await Promise.all([ensureInbox(), repoItems()])
  if (!inbox) return void Toast.Show({ variant: "error", title: "Couldn't load your GitHub work", description: useState().inboxError() })
  const groups: Array<[string, readonly Item[]]> =
    kind === "issue"
      ? [["Assigned to you", inbox.issues], ...(repo ? [[repo.repo, repo.issues] as [string, readonly Item[]]] : [])]
      : [["Review requests", inbox.reviewRequests], ["Your pull requests", inbox.pulls], ...(repo ? [[repo.repo, repo.pulls] as [string, readonly Item[]]] : [])]
  // An item in more than one group is listed once, in the first.
  const items = new Map<string, { item: Item; group: string }>()
  for (const [group, entries] of groups) for (const item of entries) if (!items.has(itemKey(item))) items.set(itemKey(item), { item, group })
  const picked = await Dialog.SelectAsync({
    title: kind === "issue" ? "Start a session from an issue" : intent === "review" ? "Review a pull request with the agent" : "Start a session from a pull request",
    placeholder: "Search by title, number, or repository",
    options: [...items].map(([value, { item, group }]) => ({ value, label: `#${item.number} ${item.title}`, description: item.repo, group })),
  })
  const item = picked ? items.get(picked)?.item : undefined
  if (item) startSession({ repo: item.repo, number: item.number, title: item.title, kind }, kind === "pull" ? intent : undefined)
}

/** Starts from the item named after the command, or asks for one when none is. */
async function startFrom(kind: "issue" | "pull", text: string | undefined) {
  const state = useState()
  const { Sessions, Toast } = services()
  const parsed = text?.trim() ? parseItemArgument(text) : undefined
  if (!parsed) return pickItem(kind, "work")
  const session = Sessions.Routed()
  const { number } = parsed
  const repo = parsed.repo ?? (session ? state.branches.get(session.directory)?.repo : undefined)
  if (!repo) return void Toast.Show({ variant: "error", title: "Which repository?", description: "Use owner/repo#number outside a GitHub session." })
  try {
    const { title } = kind === "issue" ? await state.gh().issue({ repo, number }) : await state.gh().pull({ repo, number })
    startSession({ repo, number, kind, title })
  } catch (error) {
    Toast.Show({ variant: "error", title: `Couldn't find ${repo}#${number}`, description: errorMessage(error) })
  }
}

type BranchPull = NonNullable<Awaited<ReturnType<typeof branchPull>>>

/** The panel's commands, in the command palette and as slash commands in the message box. */
export function addCommands(toggleWork: () => void) {
  const { Layout, Sessions } = services()
  const add = (id: string, title: string, spec: Omit<CommandSpec, "id" | "title" | "group">) =>
    app().AddCommand({ id, title: `GitHub: ${title}`, group: "GitHub", ...spec })
  /** A command about the pull request of the session's branch. */
  const forBranch = (id: string, title: string, keywords: string, run: (found: BranchPull) => void, more: Partial<CommandSpec> = {}) =>
    add(id, title, {
      keywords,
      requiresSession: true,
      ...more,
      run: async () => {
        const found = await branchPull()
        if (found) run(found)
      },
    })

  add("work", "Sessions, pull requests and issues", {
    description: "The GitHub panel: sessions by repository, your pull requests, review requests and issues",
    keywords: "github inbox pull requests issues reviews copilot repositories sessions my work",
    slash: { name: "work" },
    featured: true,
    run: toggleWork,
  })
  forBranch("pull", "Open this branch's pull request", "github pr review checks ci", ({ pull }) => useState().openPull(pull), {
    description: "Its conversation, checks and files",
    slash: { name: "pr" },
  })
  add("create-pull", "Create pull request", {
    description: "From this session's branch",
    keywords: "github pr open push",
    slash: { name: "create-pr" },
    requiresSession: true,
    run: () => {
      const session = Sessions.Routed()
      if (session) createPull(session.directory)
    },
  })
  add("issue", "Start a session from an issue…", {
    description: "Pick one, or give its number or address",
    keywords: "github issue worktree branch new session",
    slash: { name: "issue", arguments: true },
    run: (input) => startFrom("issue", input),
  })
  add("pull-session", "Start a session from a pull request…", {
    description: "Pick one, or give its number or address",
    keywords: "github pr checkout worktree new session",
    slash: { name: "pr-session", arguments: true },
    run: (input) => startFrom("pull", input),
  })
  add("review", "Review a pull request with the agent…", {
    description: "Pick one for the agent to read and review",
    keywords: "github code review pr agent",
    slash: { name: "review-pr" },
    run: () => pickItem("pull", "review"),
  })
  forBranch("fix-checks", "Fix this branch's failing checks", "github ci actions failing tests", ({ pull, target }) => void sendPrompt(pull, "fix-checks", target))
  forBranch("address-feedback", "Address review feedback on this branch", "github review comments changes requested", ({ pull, target }) => void sendPrompt(pull, "address-feedback", target))
  forBranch("agent-merge", "Agent Merge for this branch…", "github auto merge ci green land", ({ pull, target }) => agentMergeFor(pull, target))
  forBranch("merge", "Merge this branch's pull request…", "github merge squash rebase", ({ pull }) => mergePull(pull))
  add("settings", "Settings", { run: () => Layout.OpenSettings("github-app") })
}
