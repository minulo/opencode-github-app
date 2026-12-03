import type { Plugin } from "@opencode/plugin"
import { parseUrl, urlOf, type Route } from "../gui/nav"
import { sessionState, sessionTree, type SessionState } from "../gui/model"
import type { BranchPull, OpenEvent, PreparedEvent, RepoEntry, SessionEntry, Settings, ToolSummary } from "../shared/types"
import { branchKey } from "../shared/types"

type ToolEditor = Parameters<Parameters<Plugin.Context["tool"]["transform"]>[0]>[0]
/** A tool as `tool.transform` adds it. */
export type ToolInfo = Parameters<ToolEditor["add"]>[0]
type ToolContext = Parameters<ToolInfo["execute"]>[1]

/** What the tools ask OpenCode before a change, as `permission.assert` takes it. */
export type AskRequest = Parameters<Plugin.Context["permission"]["assert"]>[0]

/** What a prepared session is, for the agent's answer and the panel. */
export type PreparedSession = { sessionID: string; title: string; prompt: string; directory: string; branch: string; route: Route }

export type PrepareInput = {
  repo: string
  issue?: number
  pull?: number
  prompt?: string
  title?: string
  workspace?: "worktree" | "checkout"
  /** What the chat decided, added to the prompt. */
  handoff?: string
  /** The session whose agent prepared it: the chat it came from. */
  from?: string
}

/** The panel's server part, as the tools use it. */
export type ToolApi = {
  /** Every repository found on this computer and on GitHub. */
  repositories(): Promise<RepoEntry[]>
  settings(): Promise<Pick<Settings, "pinned" | "removed">>
  sessions(archived: boolean): Promise<SessionEntry[]>
  /** The newest pull request of each branch, by `repo\nbranch`. */
  pulls(heads: Array<{ repo: string; branch: string }>): Promise<Record<string, BranchPull>>
  listRepo(repo: string, listed: boolean): Promise<unknown>
  addFolder(directory: string): Promise<{ repo: string; directory: string }>
  archive(sessionID: string, archived: boolean): Promise<void>
  /** Makes a session, in a worktree or the checkout, without sending anything to it. */
  prepare(input: PrepareInput): Promise<PreparedSession>
  emit(name: "open", data: OpenEvent): void
  emit(name: "prepared", data: PreparedEvent): void
  /** Asks the user through OpenCode's approval prompt. Resolves when allowed; rejects when refused. */
  ask(request: AskRequest): Promise<void>
}

/** The permission actions of the tools that change something. OpenCode asks before each, unless the user allowed it always. */
export const CHANGE_ACTIONS = [
  "github_app.add_repository",
  "github_app.remove_repository",
  "github_app.archive_session",
  "github_app.prepare_session",
] as const

type Rule = { action: string; resource: string; effect: "allow" | "deny" | "ask" }

/**
 * An agent's permission rules with an `ask` rule for each change action. OpenCode's base rule allows every action
 * and the last matching rule wins, so the ask rules go right after the base rule: a rule the user wrote for one of
 * these actions comes later and still wins, as does an approval saved with Always.
 */
export function askForChanges<R extends Rule>(rules: readonly R[]): R[] {
  const missing = CHANGE_ACTIONS.filter((action) => !rules.some((rule) => rule.action === action))
  if (!missing.length) return [...rules]
  const base = rules[0]?.action === "*" && rules[0].resource === "*" && rules[0].effect === "allow" ? 1 : 0
  const asks = missing.map((action) => ({ action, resource: "*", effect: "ask" }) as R)
  return [...rules.slice(0, base), ...asks, ...rules.slice(base)]
}

const REPO = /^[\w.-]+\/[\w.-]+$/

const STATES: Record<SessionState, string> = {
  approval: "waiting for the user's approval",
  question: "waiting for the user's answer",
  working: "working",
  background: "running work in the background",
  failed: "its last run failed",
  stopped: "its last run was stopped",
  unread: "finished while the user was away",
  done: "finished",
  idle: "idle",
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function repoName(value: unknown) {
  const repo = text(value)
  if (!repo || !REPO.test(repo)) throw new Error("Name the repository as owner/name, like canonical/rockcraft.")
  return repo
}

function number(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined
}

function fields(input: unknown) {
  return (input && typeof input === "object" ? input : {}) as Record<string, unknown>
}

/** What a tool asks OpenCode before it changes something. A refusal rejects, which ends the agent's step. */
function request(context: ToolContext, action: (typeof CHANGE_ACTIONS)[number], resources: string[], description: string): AskRequest {
  return {
    sessionID: context.sessionID,
    agent: context.agent,
    action,
    resources,
    save: ["*"],
    metadata: { description },
    source: { type: "tool", messageID: context.messageID, id: context.id },
  } as AskRequest
}

function pullText(pull: BranchPull) {
  const state = pull.state === "OPEN" ? (pull.isDraft ? "draft" : "open") : pull.state.toLowerCase()
  const checks = pull.checks === "none" ? "" : `, checks ${pull.checks === "success" ? "passing" : pull.checks === "failure" ? "failing" : pull.checks}`
  return `pull request #${pull.number} (${state}${checks})`
}

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
})

/**
 * The tools that let an agent see and change the GitHub panel: the repositories in its list, the sessions and what
 * each is doing, and the page each session's panel shows. Reading never asks; every change asks through OpenCode's
 * approval prompt first. No tool deletes a session, a worktree or a clone, and none sends anything to a session.
 */
export function panelTools(api: ToolApi): ToolInfo[] {
  return [
    {
      name: "github_app_repositories",
      description:
        "List the repositories in the GitHub panel's list (the ones the user added, and the ones with sessions, less the ones the user removed), with each one's checkout on this computer and how many sessions it has. With all, also list the other repositories found on this computer and on GitHub that could be added.",
      input: object({ all: { type: "boolean", description: "Also list repositories that are not in the list." } }),
      execute: async (input) => {
        const [repos, settings, sessions] = await Promise.all([api.repositories(), api.settings(), api.sessions(false)])
        const tree = sessionTree({ sessions, repos, added: settings.pinned, removed: settings.removed })
        const line = (repo: string, entry?: RepoEntry, count?: number) =>
          `- ${repo}: ${entry?.local ? `checkout ${entry.local.directory}` : "not cloned on this computer"}${count === undefined ? "" : `, ${count} session${count === 1 ? "" : "s"}`}`
        const lines = ["In the list:", ...(tree.folders.length ? tree.folders.map((folder) => line(folder.repo, folder.entry, folder.sessions.length)) : ["- (none)"])]
        if (fields(input).all === true) lines.push("", "Not in the list:", ...(tree.available.length ? tree.available.map((entry) => line(entry.repo, entry)) : ["- (none)"]))
        return { content: lines.join("\n") }
      },
    },
    {
      name: "github_app_sessions",
      description:
        "List the sessions in the GitHub panel, newest first: each one's id, title, repository and branch (or chat, for a session in no repository), what its agent is doing, and its branch's pull request. With archived, list the archived sessions instead. With repo, only that repository's.",
      input: object({
        repo: { type: "string", description: "Only this repository's sessions, as owner/name." },
        archived: { type: "boolean", description: "List archived sessions instead." },
      }),
      execute: async (input) => {
        const options = fields(input)
        const archived = options.archived === true
        const only = text(options.repo)
        const sessions = (await api.sessions(archived)).filter((session) => !only || session.repo === only)
        const heads = sessions.filter((session) => session.repo && session.branch).map((session) => ({ repo: session.repo!, branch: session.branch! }))
        const pulls = heads.length ? await api.pulls(heads).catch(() => ({}) as Record<string, BranchPull>) : {}
        const lines = sessions.map((session) => {
          const pull = session.repo && session.branch ? pulls[branchKey(session.repo, session.branch)] : undefined
          const where = session.repo ? `${session.repo}${session.branch ? `, branch ${session.branch}` : ""}` : "chat"
          return `- ${session.id} “${session.title}”: ${where}; ${archived ? "archived" : STATES[sessionState(session)]}${pull ? `; ${pullText(pull)}` : ""}`
        })
        return { content: lines.length ? `${archived ? "Archived sessions" : "Sessions"}, newest first:\n${lines.join("\n")}` : "No sessions." }
      },
    },
    {
      name: "github_app_add_repository",
      description:
        "Add a repository to the GitHub panel's list, by name (owner/name) or by a folder on this computer that holds a clone of it. Asks the user first. It changes nothing on disk or on GitHub.",
      input: object({
        repo: { type: "string", description: "The repository, as owner/name." },
        directory: { type: "string", description: "A folder on this computer with a clone of the repository." },
      }),
      execute: async (input, context) => {
        const options = fields(input)
        const directory = text(options.directory)
        const repo = directory ? undefined : repoName(options.repo)
        const what = repo ?? directory!
        await api.ask(request(context, "github_app.add_repository", [what], `Add ${what} to the GitHub panel's list`))
        if (directory) {
          const added = await api.addFolder(directory)
          return { content: `Added ${added.repo} to the list, with its checkout ${added.directory}.` }
        }
        await api.listRepo(repo!, true)
        return { content: `Added ${repo} to the list.` }
      },
    },
    {
      name: "github_app_remove_repository",
      description:
        "Remove a repository from the GitHub panel's list. Its sessions leave the list with it and come back if it is added again. Asks the user first. Nothing is deleted: its files, worktrees and sessions stay as they are.",
      input: object({ repo: { type: "string", description: "The repository, as owner/name." } }, ["repo"]),
      execute: async (input, context) => {
        const repo = repoName(fields(input).repo)
        await api.ask(request(context, "github_app.remove_repository", [repo], `Remove ${repo} from the GitHub panel's list`))
        await api.listRepo(repo, false)
        return { content: `Removed ${repo} from the list. Its files and sessions are untouched, and adding it again brings its sessions back.` }
      },
    },
    {
      name: "github_app_archive_session",
      description:
        "Archive a session, by id, so it leaves the session list; with archived false, restore an archived one. Asks the user first. Nothing in the session is deleted. A session cannot archive itself.",
      input: object(
        {
          sessionID: { type: "string", description: "The session's id, as github_app_sessions lists it." },
          archived: { type: "boolean", description: "False restores an archived session. Defaults to true." },
        },
        ["sessionID"],
      ),
      execute: async (input, context) => {
        const options = fields(input)
        const sessionID = text(options.sessionID)
        if (!sessionID) throw new Error("Give the session's id, as github_app_sessions lists it.")
        const archived = options.archived !== false
        if (archived && sessionID === context.sessionID) throw new Error("A tool can't archive the session it runs in. The user can archive it from the session list.")
        const session = (await api.sessions(!archived)).find((entry) => entry.id === sessionID)
        const name = session ? `“${session.title}”` : sessionID
        await api.ask(request(context, "github_app.archive_session", [sessionID], `${archived ? "Archive" : "Restore"} the session ${name}`))
        await api.archive(sessionID, archived)
        return { content: archived ? `Archived ${name}. It is under Archived sessions; nothing in it was deleted.` : `Restored ${name} to the session list.` }
      },
    },
    {
      name: "github_app_prepare_session",
      description:
        "Prepare a new session in a repository: in its own worktree (the default) or the existing checkout, for an issue or a pull request when one is given. Its prompt waits in the session's message box for the user to read and send: nothing is sent and the agent does not start. Give a handoff of what this conversation decided, so the session starts where it left off; the session is linked to this conversation. Asks the user first.",
      input: object(
        {
          repo: { type: "string", description: "The repository, as owner/name. It must be cloned on this computer." },
          issue: { type: "number", description: "An issue to work on." },
          pull: { type: "number", description: "A pull request to continue." },
          prompt: { type: "string", description: "Without an issue or pull request: what the session's message box starts with." },
          title: { type: "string", description: "The session's title, without an issue or pull request." },
          workspace: { type: "string", enum: ["worktree", "checkout"], description: "A new worktree (the default) or the existing checkout." },
          handoff: {
            type: "string",
            description: "Three to eight lines of what this conversation decided: constraints, preferences, links and open questions. It follows the prompt. No secrets.",
          },
        },
        ["repo"],
      ),
      execute: async (input, context) => {
        const options = fields(input)
        const repo = repoName(options.repo)
        const issue = number(options.issue)
        const pull = number(options.pull)
        if (issue && pull) throw new Error("Give an issue or a pull request, not both.")
        const what = issue ? `${repo}#${issue}` : pull ? `${repo}#${pull}` : repo
        await api.ask(request(context, "github_app.prepare_session", [what], `Prepare a session for ${what}, without sending anything`))
        const prepared = await api.prepare({
          repo,
          ...(issue ? { issue } : {}),
          ...(pull ? { pull } : {}),
          ...(text(options.prompt) ? { prompt: text(options.prompt) } : {}),
          ...(text(options.title) ? { title: text(options.title) } : {}),
          ...(options.workspace === "checkout" || options.workspace === "worktree" ? { workspace: options.workspace } : {}),
          ...(text(options.handoff) ? { handoff: text(options.handoff) } : {}),
          from: context.sessionID,
        })
        api.emit("prepared", { sessionID: prepared.sessionID, title: prepared.title, prompt: prepared.prompt, route: prepared.route })
        return {
          content: `Prepared the session “${prepared.title}” (${prepared.sessionID}) on branch ${prepared.branch}, in ${prepared.directory}. Nothing was sent: its prompt waits in its message box, and the user opens it from the GitHub panel's session list to read and send it.`,
        }
      },
    },
    {
      name: "github_app_open",
      description:
        "Show a page in the GitHub panel beside this session: a pull request, an issue or a repository, by its github.com address or by repo and number. It only changes what the panel shows.",
      input: object({
        url: { type: "string", description: "A github.com address of a repository, pull request or issue." },
        repo: { type: "string", description: "The repository, as owner/name, when there is no address." },
        number: { type: "number", description: "With repo: the pull request's or issue's number." },
        kind: { type: "string", enum: ["pull", "issue"], description: "With number: a pull request or an issue. An issue's number that is a pull request's opens the pull request." },
      }),
      execute: async (input, context) => {
        const options = fields(input)
        const url = text(options.url)
        let route: Route | undefined
        if (url) route = parseUrl(url)
        else {
          const repo = repoName(options.repo)
          const at = number(options.number)
          route = !at ? { page: "repo", repo } : options.kind === "pull" ? { page: "pull", repo, number: at } : { page: "issue", repo, number: at }
        }
        if (!route) throw new Error(`${url} isn't a page the GitHub panel can show. Give a github.com address of a repository, pull request or issue.`)
        api.emit("open", { sessionID: context.sessionID, route })
        return { content: `The GitHub panel beside this session now shows ${urlOf(route) ?? "its home page"}.` }
      },
    },
  ]
}

const KINDS: Record<string, ToolSummary["kind"]> = {
  github_app_repositories: "read",
  github_app_sessions: "read",
  github_app_add_repository: "change",
  github_app_remove_repository: "change",
  github_app_archive_session: "change",
  github_app_prepare_session: "change",
  github_app_open: "panel",
}

/** What each tool does, and whether it reads, moves the panel, or changes something and so asks first. */
export function toolSummaries(): ToolSummary[] {
  const unused = async () => {
    throw new Error("unused")
  }
  const idle = { repositories: unused, settings: unused, sessions: unused, pulls: unused, listRepo: unused, addFolder: unused, archive: unused, prepare: unused, emit: () => undefined, ask: unused } as unknown as ToolApi
  return panelTools(idle).map((tool) => ({ name: tool.name, description: tool.description, kind: KINDS[tool.name] ?? "change" }))
}
