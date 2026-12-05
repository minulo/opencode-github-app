import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { Plugin } from "@opencode/plugin"
import { GitHubApp, errorMessage } from "./rpc"
import type {
  AgentMergeJob,
  BranchPull,
  BranchStatus,
  ChangedEvent,
  Inbox,
  ItemRef,
  NewSessionInput,
  OpenEvent,
  PreparedEvent,
  PromptIntent,
  RepoEntry,
  Repositories,
  SessionEntry,
  SessionLink,
  SessionMode,
  Settings,
} from "./shared/types"
import { branchKey, itemKey } from "./shared/types"
import { AgentMerge } from "./server/agent-merge"
import { buildCatalog } from "./server/catalog"
import { CommandError, gh, git, gitOk, setGhOverride } from "./server/exec"
import { localChanges } from "./server/changes"
import { offerChatActions } from "./server/chat-prompt"
import * as github from "./server/github"
import * as more from "./server/github-more"
import * as timeline from "./server/timeline"
import { AUTOPILOT_SYSTEM, feedbackPrompt, fixChecksPrompt, issuePrompt, openThreads, pullReviewPrompt, pullWorkPrompt } from "./server/prompts"
import { clone, cloneTarget, currentBranch, expandHome, forgetScan, remotes, repoOf, slug } from "./server/repos"
import { listed, toSessionEntry } from "./server/sessions"
import { joining, relistAll } from "./server/listing"
import { allLinks, chatsFolder, createRepoSession, findLocal, getLink, liveLinks, prepareSession, rememberCheckout, setLink, start } from "./server/workspace"
import { askForChanges, panelTools, toolSummaries, type PrepareInput, type PreparedSession, type ToolApi } from "./server/tools"
import { loadOrigins, readSkill, saveOrigin, withHandoff } from "./server/handoff"

type Context = Plugin.Context
type Json = Parameters<Context["storage"]["set"]>[1]

/** Distinguishes this module's code from an earlier copy that is still loaded during a hot reload. */
const BUILD = `${Date.now()}-${Math.random()}`

type Shared = {
  contexts: Context[]
  emitters: Array<
    (
      event:
        | { name: "changed"; data: ChangedEvent }
        | { name: "agentMerge"; data: { job: AgentMergeJob } }
        | { name: "open"; data: OpenEvent }
        | { name: "prepared"; data: PreparedEvent },
    ) => void
  >
  runner?: AgentMerge
  runnerBuild?: string
  settings?: Settings
  inbox?: { value: Omit<Inbox, "links" | "fetchedAt">; at: number }
  inboxPending?: Promise<unknown>
  branches: Map<string, { value: BranchStatus; at: number }>
  repositories?: { value: Repositories; at: number }
  repositoriesPending?: Promise<unknown>
  folders: Map<string, { value: { repo?: string; branch?: string }; at: number }>
  branchPulls: Map<string, { value: BranchPull | undefined; at: number }>
}

const shared: Shared = ((globalThis as Record<symbol, unknown>)[Symbol.for("opencode-github-app.shared")] ??= {
  contexts: [],
  emitters: [],
  branches: new Map(),
  folders: new Map(),
  branchPulls: new Map(),
}) as Shared
// A copy loaded before these fields existed shares its object: give it the new ones.
shared.folders ??= new Map()
shared.branchPulls ??= new Map()

const live = () => shared.contexts.at(-1)

function emit(name: "changed", data: ChangedEvent): void
function emit(name: "agentMerge", data: { job: AgentMergeJob }): void
function emit(name: "open", data: OpenEvent): void
function emit(name: "prepared", data: PreparedEvent): void
function emit(name: "changed" | "agentMerge" | "open" | "prepared", data: ChangedEvent | { job: AgentMergeJob } | OpenEvent | PreparedEvent) {
  shared.emitters.at(-1)?.({ name, data } as Parameters<Shared["emitters"][number]>[0])
}

function invalidate(event: ChangedEvent) {
  if (event.scope === "inbox" || event.scope === "pull") shared.inbox = undefined
  if (event.directory) shared.branches.delete(event.directory)
  if (event.scope === "pull" || event.scope === "branch") shared.branches.clear()
  emit("changed", event)
}

function defaults(options: Readonly<Record<string, unknown>>): Settings {
  const roots = ["~/code", "~/Developer", "~/src", "~/dev", "~/projects", "~/Projects", "~/GitHub", "~/git", "~/repos", "~/workspace", "~/Documents"]
  const cloneRoot = ["~/code", "~/Developer", "~/src", "~/dev", "~/projects"].find((root) => existsSync(expandHome(root))) ?? "~/Documents/GitHub"
  const base: Settings = {
    searchRoots: roots,
    cloneRoot,
    branchPrefix: "issue-",
    sessionAgent: "build",
    pollSeconds: 60,
    mergeMethod: "squash",
    maxAttempts: 5,
    deleteBranch: true,
    pinned: [],
    removed: [],
    chatsFolder: "~/OpenCode Chats",
    views: [],
  }
  return sanitize(base, options as Partial<Settings>)
}

function sanitize(base: Settings, patch: Partial<Settings>): Settings {
  const next = { ...base }
  if (Array.isArray(patch.searchRoots)) next.searchRoots = patch.searchRoots.filter((root) => typeof root === "string" && root.trim())
  if (typeof patch.cloneRoot === "string" && patch.cloneRoot.trim()) next.cloneRoot = patch.cloneRoot.trim()
  if (typeof patch.branchPrefix === "string") next.branchPrefix = patch.branchPrefix.trim()
  if (patch.sessionAgent === "build" || patch.sessionAgent === "plan" || patch.sessionAgent === "autopilot") next.sessionAgent = patch.sessionAgent
  if (typeof patch.pollSeconds === "number" && patch.pollSeconds >= 20) next.pollSeconds = Math.round(patch.pollSeconds)
  if (patch.mergeMethod === "squash" || patch.mergeMethod === "merge" || patch.mergeMethod === "rebase") next.mergeMethod = patch.mergeMethod
  if (typeof patch.maxAttempts === "number" && patch.maxAttempts >= 1) next.maxAttempts = Math.round(patch.maxAttempts)
  if (typeof patch.deleteBranch === "boolean") next.deleteBranch = patch.deleteBranch
  const repos = (list: unknown[]) => [...new Set(list.filter((repo): repo is string => typeof repo === "string" && /^[^/\s]+\/[^/\s]+$/.test(repo)))]
  if (Array.isArray(patch.pinned)) next.pinned = repos(patch.pinned)
  if (Array.isArray(patch.removed)) next.removed = repos(patch.removed)
  if (typeof patch.chatsFolder === "string" && patch.chatsFolder.trim()) next.chatsFolder = patch.chatsFolder.trim()
  if (Array.isArray(patch.views))
    next.views = patch.views
      .filter((view) => view && typeof view.name === "string" && typeof view.query === "string" && (view.kind === "pull" || view.kind === "issue"))
      .map((view) => ({ id: String(view.id || view.name), name: view.name.trim(), kind: view.kind, query: view.query.trim() }))
  return next
}

async function loadSettings(ctx: Context) {
  if (shared.settings) {
    shared.settings = sanitize(defaults(ctx.options), shared.settings)
    return shared.settings
  }
  const stored = await ctx.storage.get("settings")
  shared.settings = sanitize(defaults(ctx.options), (stored && typeof stored === "object" ? stored : {}) as Partial<Settings>)
  return shared.settings
}

async function saveSettings(ctx: Context, patch: Partial<Settings>) {
  const next = sanitize(await loadSettings(ctx), patch)
  await ctx.storage.set("settings", next as unknown as Json)
  shared.settings = next
  shared.repositories = undefined
  // Only where to look for checkouts makes the disk scan stale; the list of repositories does not.
  if (patch.searchRoots || patch.cloneRoot) forgetScan()
  emit("changed", { scope: "settings" })
  return next
}

/** Adds the GitHub repository of a folder on this computer to the list, and remembers that checkout. */
async function addFolder(ctx: Context, directory: string) {
  const root = (await gitOk(directory, ["rev-parse", "--show-toplevel"])) ?? directory
  const found = await repoOf(root)
  if (!found) throw new CommandError("This folder isn't a GitHub repository. A session in it is a chat.", "not_github")
  await ctx.storage.set(`repo/${found.repo}`, root)
  await listRepository(ctx, found.repo, true)
  invalidate({ scope: "repos", repo: found.repo, directory: root })
  return { repo: found.repo, directory: root }
}

/** Adds repositories to the list or removes them, in one save. */
async function listRepositories(ctx: Context, repos: readonly string[], listed: boolean) {
  const settings = await loadSettings(ctx)
  const next = relistAll(settings, repos, listed)
  if (next.pinned.join() === settings.pinned.join() && next.removed.join() === settings.removed.join()) return settings
  return saveSettings(ctx, next)
}

/** Adds a repository to the list or removes it. */
function listRepository(ctx: Context, repo: string, listed: boolean) {
  return listRepositories(ctx, [repo], listed)
}

/** Fills in the session of links whose session was started from a draft, and drops links to deleted worktrees. */
async function resolveLinks(ctx: Context, links: Record<string, SessionLink>) {
  const resolved: Record<string, SessionLink> = {}
  let lookups = 0
  for (const [key, link] of Object.entries(liveLinks(links))) {
    if (!link.sessionID && lookups < 20) {
      lookups++
      const page = await ctx.session.list({ directory: link.directory, limit: 1, order: "desc" }).catch(() => undefined)
      const session = page?.data[0]
      if (session) {
        link.sessionID = session.id
        const [repo, number] = key.split("#")
        await setLink(ctx, { repo, number: Number(number) }, link)
      }
    }
    resolved[key] = link
  }
  return resolved
}

async function inbox(ctx: Context, refresh?: boolean): Promise<Inbox> {
  if (refresh || !shared.inbox || Date.now() - shared.inbox.at > 60_000) {
    shared.inboxPending ??= github
      .inbox()
      .then((value) => {
        shared.inbox = { value, at: Date.now() }
      })
      .finally(() => {
        shared.inboxPending = undefined
      })
    await shared.inboxPending
  }
  const cached = shared.inbox!
  return { ...cached.value, links: await resolveLinks(ctx, await allLinks(ctx)), fetchedAt: cached.at }
}

/**
 * Repositories you can work in: your GitHub repositories, the ones you contribute to, and every checkout on this
 * machine. Cached for five minutes because it spans a GraphQL query and a disk scan.
 */
async function repositories(ctx: Context, refresh = false): Promise<Repositories> {
  if (!refresh && shared.repositories && Date.now() - shared.repositories.at < 5 * 60_000) return shared.repositories.value
  shared.repositoriesPending ??= (async () => {
    const settings = await loadSettings(ctx)
    const [remote, local, links] = await Promise.all([
      more.remoteRepos().catch(() => ({ viewer: "", accessible: 0, repos: [] as RepoEntry[] })),
      checkouts(ctx, settings),
      allLinks(ctx),
    ])
    const listed = new Set(remote.repos.map((repo) => repo.repo))
    const [lookups, branches] = await Promise.all([
      more.reposMeta([...local.keys()].filter((repo) => !listed.has(repo)), "local").catch(() => []),
      more.checkoutBranches(local),
    ])
    const repos = buildCatalog({
      remote: remote.repos,
      lookups,
      local,
      branches,
      pinned: settings.pinned,
      linked: Object.keys(liveLinks(links)).map((key) => key.split("#")[0]),
    })
    shared.repositories = {
      value: { viewer: remote.viewer, repos, accessible: remote.accessible, complete: false, fetchedAt: Date.now() },
      at: Date.now(),
    }
  })().finally(() => {
    shared.repositoriesPending = undefined
  })
  await shared.repositoriesPending
  return shared.repositories!.value
}

/** The checkout of each cloned repository, preferring the ones used before. */
async function checkouts(ctx: Context, settings: Settings) {
  const remembered = new Map<string, string>()
  const stored = await ctx.storage.scan({ prefix: "repo/", limit: 200 }).catch(() => undefined)
  for (const entry of stored?.entries ?? []) if (typeof entry.value === "string") remembered.set(entry.key.slice(5), entry.value)
  return more.localCheckouts(settings.searchRoots, [ctx.location.project.canonical], remembered)
}

/** The repository and branch of a session's folder, kept for half a minute: the list reloads whenever a session changes. */
async function folderInfo(directory: string) {
  const cached = shared.folders.get(directory)
  if (cached && Date.now() - cached.at < 30_000) return cached.value
  const [context, branch] = await Promise.all([repoOf(directory).catch(() => undefined), currentBranch(directory).catch(() => undefined)])
  const value = { repo: context?.repo, branch }
  shared.folders.set(directory, { value, at: Date.now() })
  return value
}

/** Sessions grouped by repository in the UI: top-level sessions, newest first, and only the archived ones when asked. */
async function sessionEntries(ctx: Context, archived = false): Promise<SessionEntry[]> {
  const page = await ctx.session.list({ limit: 60, order: "desc", ...(archived ? { archived: true } : {}) }).catch(() => undefined)
  const local = await checkouts(ctx, await loadSettings(ctx))
  const origins = await loadOrigins(ctx.storage).catch(() => new Map<string, string>())
  const entries = await Promise.all(
    (page?.data ?? [])
      .filter((session) => (archived ? !session.parentID && !!session.time.archived : listed(session)))
      .map(async (session): Promise<SessionEntry> => {
        const directory = session.location.directory
        const found = await folderInfo(directory)
        const entry = toSessionEntry(session, { ...found, worktree: false })
        const main = entry.repo ? local.get(entry.repo) : undefined
        const from = origins.get(session.id)
        return { ...entry, worktree: !!main && main !== directory, ...(from ? { from } : {}) }
      }),
  )
  const sorted = entries.sort((a, b) => b.updatedAt - a.updatedAt)
  // A repository in the list because it has a session stays there, so archiving its last session doesn't take it out.
  if (!archived) await keepInList(ctx, sorted).catch(() => undefined)
  return sorted
}

/** Adds to the list, for good, the repositories of sessions that it doesn't hold yet, unless you removed them. */
async function keepInList(ctx: Context, sessions: readonly SessionEntry[]) {
  const repos = joining(
    sessions.map((session) => session.repo),
    await loadSettings(ctx),
  )
  if (repos.length) await listRepositories(ctx, repos, true)
}

/** The newest pull request of each branch, kept for a minute. */
async function branchPullsCached(heads: readonly { repo: string; branch: string }[], refresh = false) {
  const now = Date.now()
  const missing = heads.filter((head) => {
    const cached = shared.branchPulls.get(branchKey(head.repo, head.branch))
    return refresh || !cached || now - cached.at > 60_000
  })
  if (missing.length) {
    const found = await github.branchPulls(missing)
    for (const head of missing) {
      const key = branchKey(head.repo, head.branch)
      shared.branchPulls.set(key, { value: found[key], at: now })
    }
  }
  const pulls: Record<string, BranchPull> = {}
  for (const head of heads) {
    const value = shared.branchPulls.get(branchKey(head.repo, head.branch))?.value
    if (value) pulls[branchKey(head.repo, head.branch)] = value
  }
  return pulls
}

/** A session in a repository checkout or a fresh worktree. Its first prompt comes back for the composer, unsent. */
async function newSession(ctx: Context, input: NewSessionInput, settings: Settings) {
  let local = input.directory && existsSync(input.directory) ? input.directory : undefined
  if (!local && input.repo) local = await findLocal(ctx, input.repo, settings)
  if (!local)
    throw new CommandError(
      input.repo
        ? `${input.repo} isn't cloned on this machine. Clone it into ${cloneTarget(input.repo, settings.cloneRoot)} to start a session.`
        : "Choose a repository to start a session.",
      "repo_not_found",
    )
  const context = await repoOf(local)
  const repo = input.repo ?? context?.repo
  if (!repo) throw new CommandError("This folder isn't a GitHub repository", "not_github")
  const base = input.base ?? (await github.defaultBranch(repo))
  const remote = (await remotes(local)).find((item) => item.repo === repo)?.name ?? context?.remote ?? "origin"
  let directory = local
  let branch = input.branch
  let reused = false
  if (input.workspace === "worktree") {
    await git(local, ["fetch", remote, base], { timeout: 180_000 }).catch(() => undefined)
    const prepared = await prepareSession(ctx, local, {
      name: input.branch ?? `${settings.branchPrefix}session-${slug(input.title ?? input.prompt ?? "work", 30)}`,
      branch: input.branch,
      start: `${remote}/${base}`,
    })
    directory = prepared.directory
    branch = prepared.branch
    reused = prepared.reused
  } else {
    branch = await currentBranch(local)
  }
  const title = input.title?.trim() || (input.prompt?.trim() ? input.prompt.trim().slice(0, 72) : `${repo} session`)
  const sessionID = await createRepoSession(ctx, { repo, directory, title, agent: input.agent, model: input.model }, settings)
  invalidate({ scope: "sessions", repo })
  return { directory, branch: branch ?? base, title, prompt: input.prompt ?? "", sessionID, reused, repo }
}

/**
 * A session an agent's tool prepares: for an issue or a pull request in its own worktree, else in a worktree or the
 * checkout of the repository. Nothing is sent to it.
 */
/** Prepares a session for an agent's tool call, with the chat's handoff in its prompt and a link back to the chat. */
async function prepareForAgent(ctx: Context, input: PrepareInput): Promise<PreparedSession> {
  const prepared = await prepareSessionFor(ctx, input)
  const chat = input.from ? await ctx.session.get({ sessionID: input.from }).catch(() => undefined) : undefined
  const prompt = withHandoff(prepared.prompt, input.handoff, chat?.title)
  if (input.from && input.from !== prepared.sessionID) await saveOrigin(ctx.storage, prepared.sessionID, input.from).catch(() => undefined)
  return { ...prepared, prompt }
}

async function prepareSessionFor(ctx: Context, input: PrepareInput): Promise<PreparedSession> {
  const settings = await loadSettings(ctx)
  const number = input.issue ?? input.pull
  if (number) {
    const kind = input.issue ? ("issue" as const) : ("pull" as const)
    const result = await start(ctx, { repo: input.repo, number, kind, intent: "work" }, settings)
    if (!result.sessionID) throw new CommandError("The session wasn't created", "failed")
    await listRepository(ctx, input.repo, true)
    invalidate({ scope: "inbox", repo: input.repo, number })
    invalidate({ scope: "sessions", repo: input.repo, directory: result.directory })
    const route = kind === "issue" ? { page: "issue" as const, repo: input.repo, number } : { page: "pull" as const, repo: input.repo, number }
    return { sessionID: result.sessionID, title: result.title, prompt: result.prompt, directory: result.directory, branch: result.branch, route }
  }
  const result = await newSession(ctx, { repo: input.repo, workspace: input.workspace ?? "worktree", prompt: input.prompt, title: input.title }, settings)
  await listRepository(ctx, input.repo, true)
  shared.repositories = undefined
  invalidate({ scope: "sessions", repo: input.repo, directory: result.directory })
  return { sessionID: result.sessionID, title: result.title, prompt: result.prompt, directory: result.directory, branch: result.branch, route: { page: "repo", repo: input.repo } }
}

async function branchStatus(directory: string, refresh?: boolean): Promise<BranchStatus> {
  const cached = shared.branches.get(directory)
  if (!refresh && cached && Date.now() - cached.at < 45_000) return cached.value
  let value: BranchStatus
  const context = existsSync(directory) ? await repoOf(directory) : undefined
  if (!context) value = { directory }
  else {
    const [branch, base] = await Promise.all([currentBranch(directory), github.defaultBranch(context.repo).catch(() => undefined)])
    // What the folder has changed against the default branch, for the Changes pill. Local and quick: it fetches nothing.
    const changes = await localChanges(directory, context.remote, base ?? "main").catch(() => undefined)
    try {
      const pull = branch && branch !== base ? await github.pullForBranch(context.candidates, branch, context.owners) : undefined
      const agentMerge = pull ? await shared.runner?.get(pull) : undefined
      value = { directory, repo: pull?.repo ?? context.repo, branch, defaultBranch: base, pull, agentMerge, changes }
    } catch (error) {
      value = { directory, repo: context.repo, branch, defaultBranch: base, changes, error: errorMessage(error) }
    }
  }
  shared.branches.set(directory, { value, at: Date.now() })
  return value
}

async function pushRemote(directory: string, branch: string) {
  return (
    (await gitOk(directory, ["config", `branch.${branch}.pushRemote`])) ||
    (await gitOk(directory, ["config", "remote.pushDefault"])) ||
    (await gitOk(directory, ["config", `branch.${branch}.remote`])) ||
    (await repoOf(directory))?.remote ||
    "origin"
  )
}

async function draftPull(ctx: Context, directory: string) {
  const context = await repoOf(directory)
  if (!context) throw new CommandError("This folder isn't a GitHub repository", "not_github")
  const branch = await currentBranch(directory)
  const base = await github.defaultBranch(context.repo)
  if (!branch || branch === base) throw new CommandError(`Switch to a feature branch first: you're on ${branch ?? "a detached HEAD"}`, "no_branch")
  const remote = (await remotes(directory)).find((item) => item.repo === context.repo)?.name ?? context.remote
  await git(directory, ["fetch", remote, base], { timeout: 120_000 }).catch(() => undefined)
  const range = `${remote}/${base}...HEAD`
  const [log, stat] = await Promise.all([
    gitOk(directory, ["log", "--reverse", "--format=- %s%n%b", `${remote}/${base}..HEAD`]),
    gitOk(directory, ["diff", "--stat", range]),
  ])
  const subjects = (log ?? "")
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2))
  const links = await allLinks(ctx)
  const issue = Object.entries(links).find(([key, link]) => link.directory === directory && key.startsWith(`${context.repo}#`))
  const closes = issue ? `\n\nCloses #${issue[0].split("#")[1]}` : ""
  const fallback = {
    title: subjects.at(-1) ?? branch.replace(/[-_/]+/g, " "),
    body: `${subjects.map((subject) => `- ${subject}`).join("\n")}${closes}`.trim(),
  }
  const diff = (await gitOk(directory, ["diff", range]))?.slice(0, 24_000) ?? ""
  try {
    const generated = await ctx.experimental.generate.text({
      prompt: [
        "Write a GitHub pull request title and description for the change below.",
        'Answer with JSON only: {"title": string, "body": string}.',
        "The title is imperative, under 70 characters, and may use a conventional commit prefix if the commits do.",
        "The body is Markdown: a short summary paragraph, then a bulleted list of the notable changes, then how it was tested if the commits say. Don't invent facts.",
        `Commits:\n${log ?? ""}`,
        `Diff stat:\n${stat ?? ""}`,
        `Diff (may be truncated):\n${diff}`,
      ].join("\n\n"),
    })
    const json = generated.text.match(/\{[\s\S]*\}/)?.[0]
    const parsed = json ? (JSON.parse(json) as { title?: unknown; body?: unknown }) : {}
    if (typeof parsed.title === "string" && parsed.title.trim()) {
      return {
        title: parsed.title.trim(),
        body: `${typeof parsed.body === "string" ? parsed.body.trim() : fallback.body}${closes && !String(parsed.body).includes("Closes #") ? closes : ""}`,
        base,
        branch,
        repo: context.repo,
      }
    }
  } catch {}
  return { ...fallback, base, branch, repo: context.repo }
}

async function createPull(
  ctx: Context,
  input: { directory: string; title: string; body: string; base?: string; draft?: boolean },
) {
  const context = await repoOf(input.directory)
  if (!context) throw new CommandError("This folder isn't a GitHub repository", "not_github")
  const branch = await currentBranch(input.directory)
  const base = input.base ?? (await github.defaultBranch(context.repo))
  if (!branch || branch === base) throw new CommandError("Switch to a feature branch before opening a pull request", "no_branch")
  if (!input.title.trim()) throw new CommandError("The pull request needs a title", "invalid")
  const remote = await pushRemote(input.directory, branch)
  await git(input.directory, ["push", "--set-upstream", remote, `HEAD:refs/heads/${branch}`], { timeout: 180_000 })
  const pushRepo = (await remotes(input.directory)).find((item) => item.name === remote)?.repo ?? context.repo
  const head = pushRepo === context.repo ? branch : `${pushRepo.split("/")[0]}:${branch}`
  const args = ["pr", "create", "--repo", context.repo, "--base", base, "--head", head, "--title", input.title, "--body", input.body]
  if (input.draft) args.push("--draft")
  const output = await gh(args, { cwd: input.directory, timeout: 120_000 })
  const url = output.trim().split("\n").at(-1) ?? ""
  const number = Number(url.match(/\/pull\/(\d+)/)?.[1])
  if (!number) throw new CommandError(`gh didn't return a pull request URL: ${output.trim()}`, "command_failed")
  const sessions = await ctx.session.list({ directory: input.directory, limit: 1, order: "desc" }).catch(() => undefined)
  await setLink(ctx, { repo: context.repo, number }, {
    directory: input.directory,
    branch,
    sessionID: sessions?.data[0]?.id,
    updatedAt: Date.now(),
  })
  invalidate({ scope: "pull", repo: context.repo, number, directory: input.directory })
  return { number, url, repo: context.repo }
}

async function buildPrompt(ref: ItemRef & { intent: PromptIntent; directory?: string; threadId?: string }) {
  const pull = await github.pullDetail(ref)
  const directory = ref.directory
  let push = "git push"
  if (directory) {
    const branch = await currentBranch(directory)
    if (branch && branch !== pull.headRef) push = `git push ${(await gitOk(directory, ["config", `branch.${branch}.remote`])) || "origin"} HEAD:${pull.headRef}`
  }
  switch (ref.intent) {
    case "fix-checks":
      return fixChecksPrompt(pull, await github.failedLogs(ref.repo, pull.checkRuns), push)
    case "address-feedback":
    case "fix-thread": {
      // One thread, when the request names it: the review comment the user pressed Fix on.
      const one = ref.threadId ? pull.threads.filter((thread) => thread.id === ref.threadId) : []
      if (one.length) return feedbackPrompt(pull, one, [], push)
      const reviews = pull.timeline.filter((entry) => entry.type === "review" && entry.state === "CHANGES_REQUESTED")
      return feedbackPrompt(pull, openThreads(pull), reviews, push)
    }
    case "review":
      return pullReviewPrompt(pull)
    case "continue":
      return pullWorkPrompt(pull, { branch: pull.headRef, push })
  }
}

function codeOf(error: unknown) {
  return error instanceof CommandError ? error.code : "error"
}

/** RPC values must be JSON: drop undefined fields. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

async function guard<T, E>(
  context: { error: (type: "failed", message: string, data: { code: string }) => E },
  fn: () => Promise<T>,
): Promise<T | E> {
  try {
    return plain(await fn())
  } catch (error) {
    return context.error("failed", errorMessage(error), { code: codeOf(error) })
  }
}

const SKILL_FILE = fileURLToPath(new URL("../skills/github-app-sessions/SKILL.md", import.meta.url))

/** Adds the plugin's skill, unless a skill of the same name is already there, such as a copy you edited. */
async function addSkill(ctx: Context) {
  const skill = readSkill(await readFile(SKILL_FILE, "utf8"))
  await ctx.skill.transform((editor) => {
    if (editor.list().some((entry) => entry.name === skill.name)) return
    editor.add({ id: skill.name, name: skill.name, description: skill.description, path: SKILL_FILE, content: skill.content } as Parameters<typeof editor.add>[0])
  })
}

async function sessionDirectory(ctx: Context, sessionID: string) {
  const session = await ctx.session.get({ sessionID })
  return session.location.directory as string
}

async function note(ctx: Context, sessionID: string, text: string) {
  await ctx.session.synthetic({ sessionID, text, description: "GitHub", resume: false }).catch(() => undefined)
}

export default Plugin.define({
  id: "github-app",
  async setup(ctx) {
    shared.contexts.push(ctx)
    if (typeof ctx.options.gh === "string") setGhOverride(ctx.options.gh)

    const registration = await ctx.rpc.register(GitHubApp, {
      status: async (_input, context) =>
        guard(context, async () => {
          try {
            const status = await github.ghStatus()
            return { ok: true, gh: status.path, version: status.version, user: status.user }
          } catch (error) {
            return { ok: false, error: errorMessage(error) }
          }
        }),
      settings: async (_input, context) => guard(context, () => loadSettings(ctx)),
      updateSettings: async (input, context) => guard(context, () => saveSettings(ctx, input)),
      inbox: async (input, context) => guard(context, () => inbox(ctx, input.refresh)),
      search: async (input, context) => guard(context, async () => ({ items: await github.search(input.query, input.repo) })),
      repository: async (input, context) =>
        guard(context, async () => {
          const repo = await repoOf(input.directory)
          if (!repo) throw new CommandError("This folder isn't a GitHub repository", "not_github")
          const overview = await github.repository(repo.repo)
          const links = await resolveLinks(ctx, await allLinks(ctx))
          return {
            repo: repo.repo,
            directory: input.directory,
            ...overview,
            links: Object.fromEntries(Object.entries(links).filter(([key]) => key.startsWith(`${repo.repo}#`))),
          }
        }),
      branch: async (input, context) => guard(context, () => branchStatus(input.directory, input.refresh)),
      pull: async (input, context) =>
        guard(context, async () => {
          const [pull, link, agentMerge] = await Promise.all([
            github.pullDetail(input),
            getLink(ctx, input),
            shared.runner?.get(input),
          ])
          return { ...pull, link: link && existsSync(link.directory) ? link : undefined, agentMerge }
        }),
      pullFiles: async (input, context) => guard(context, () => github.pullFiles(input)),
      issue: async (input, context) =>
        guard(context, async () => {
          const [issue, link] = await Promise.all([github.issueDetail(input), getLink(ctx, input)])
          return { ...issue, link: link && existsSync(link.directory) ? link : undefined }
        }),
      conversation: async (input, context) => guard(context, () => timeline.conversation(input, input.kind)),
      pullCommits: async (input, context) => guard(context, async () => ({ commits: await timeline.pullCommits(input) })),
      review: async (input, context) =>
        guard(context, async () => {
          if (input.event !== "APPROVE" && !input.body.trim() && !input.comments.length)
            throw new CommandError("Write a comment before submitting the review", "invalid")
          const result = await github.submitReview(input, input.event, input.body, input.comments)
          invalidate({ scope: "pull", repo: input.repo, number: input.number })
          return result
        }),
      comment: async (input, context) =>
        guard(context, async () => {
          if (!input.body.trim()) throw new CommandError("The comment is empty", "invalid")
          const result = await github.addComment(input, input.body)
          invalidate({ scope: "pull", repo: input.repo, number: input.number })
          return result
        }),
      merge: async (input, context) =>
        guard(context, async () => {
          const settings = await loadSettings(ctx)
          const result = await github.mergePull(input, input.method, {
            deleteBranch: input.deleteBranch ?? settings.deleteBranch,
            auto: input.auto,
          })
          invalidate({ scope: "pull", repo: input.repo, number: input.number })
          return result
        }),
      draftPull: async (input, context) => guard(context, () => draftPull(ctx, input.directory)),
      createPull: async (input, context) => guard(context, () => createPull(ctx, input)),
      start: async (input, context) =>
        guard(context, async () => {
          const result = await start(ctx, input, await loadSettings(ctx))
          await listRepository(ctx, input.repo, true)
          invalidate({ scope: "inbox", repo: input.repo, number: input.number })
          return result
        }),
      prompt: async (input, context) => guard(context, async () => ({ prompt: await buildPrompt(input) })),
      send: async (input, context) =>
        guard(context, async () => {
          await ctx.session.prompt({ sessionID: input.sessionID, text: input.text })
          return {}
        }),
      agentMerge: async (input, context) =>
        guard(context, async () => {
          if (!shared.runner) throw new CommandError("Agent Merge isn't running", "unavailable")
          const job = await shared.runner.enable(input)
          shared.branches.delete(input.directory)
          return job
        }),
      stopAgentMerge: async (input, context) =>
        guard(context, async () => {
          await shared.runner?.disable(input)
          shared.branches.clear()
          return {}
        }),
      agentMergeJobs: async (_input, context) => guard(context, async () => ({ jobs: (await shared.runner?.list()) ?? [] })),
      resolveRepo: async (input, context) =>
        guard(context, async () => {
          const settings = await loadSettings(ctx)
          return {
            directory: (await findLocal(ctx, input.repo, settings)) ?? null,
            cloneTarget: cloneTarget(input.repo, settings.cloneRoot),
          }
        }),
      cloneRepo: async (input, context) =>
        guard(context, async () => {
          const settings = await loadSettings(ctx)
          const directory = (await findLocal(ctx, input.repo, settings)) ?? (await clone(input.repo, settings.cloneRoot))
          await ctx.storage.set(`repo/${input.repo}`, directory)
          shared.repositories = undefined
          invalidate({ scope: "repos", repo: input.repo, directory })
          return { directory }
        }),
      repositories: async (input, context) => guard(context, () => repositories(ctx, input.refresh)),
      searchRepos: async (input, context) => guard(context, async () => ({ repos: await more.searchRepos(input.query) })),
      repoItems: async (input, context) =>
        guard(context, async () => {
          const [overview, links] = await Promise.all([github.repository(input.repo), allLinks(ctx)])
          return {
            ...overview,
            links: Object.fromEntries(Object.entries(liveLinks(links)).filter(([key]) => key.startsWith(`${input.repo}#`))),
          }
        }),
      sessions: async (input, context) => guard(context, async () => ({ sessions: await sessionEntries(ctx, input.archived) })),
      archiveSession: async (input, context) =>
        guard(context, async () => {
          await ctx.session.update({ sessionID: input.sessionID, archived: input.archived })
          invalidate({ scope: "sessions" })
          return {}
        }),
      sessionPulls: async (input, context) => guard(context, async () => ({ pulls: await branchPullsCached(input.heads, input.refresh) })),
      newSession: async (input, context) =>
        guard(context, async () => {
          const result = await newSession(ctx, input, await loadSettings(ctx))
          if (result.repo) await listRepository(ctx, result.repo, true)
          shared.repositories = undefined
          invalidate({ scope: "sessions", repo: input.repo, directory: result.directory })
          return result
        }),
      listRepo: async (input, context) => guard(context, () => listRepository(ctx, input.repo, input.listed)),
      listRepos: async (input, context) =>
        guard(context, () => listRepositories(ctx, (input.repos ?? []).filter((repo) => typeof repo === "string"), input.listed)),
      chatsFolder: async (_input, context) => guard(context, async () => chatsFolder(await loadSettings(ctx))),
      tools: async (_input, context) => guard(context, async () => ({ tools: toolSummaries() })),
      addFolder: async (input, context) => guard(context, () => addFolder(ctx, input.directory)),
      pullAction: async (input, context) =>
        guard(context, async () => {
          const message = await more.pullAction(input, input.action, input.reviewers)
          invalidate({ scope: "pull", repo: input.repo, number: input.number })
          return { message }
        }),
      issueAction: async (input, context) =>
        guard(context, async () => {
          const message = await more.issueAction(input, input.action)
          invalidate({ scope: "inbox", repo: input.repo, number: input.number })
          return { message }
        }),
      createIssue: async (input, context) =>
        guard(context, async () => {
          const created = await more.createIssue(input.repo, input.title, input.body, input.labels)
          invalidate({ scope: "inbox", repo: created.repo, number: created.number })
          return created
        }),
      resolveThread: async (input, context) =>
        guard(context, async () => {
          await more.resolveThread(input.threadId, input.resolve)
          return {}
        }),
      reply: async (input, context) =>
        guard(context, async () => {
          const result = await more.replyToComment(input, input.commentId, input.body)
          invalidate({ scope: "pull", repo: input.repo, number: input.number })
          return result
        }),
      notifications: async (input, context) => guard(context, async () => ({ items: await more.notifications(input.all) })),
      markRead: async (input, context) =>
        guard(context, async () => {
          await more.markRead(input.id)
          return {}
        }),
      activity: async (input, context) =>
        guard(context, async () => ({
          markdown: await more.activitySince(new Date(Date.now() - (input.hours ?? 24) * 60 * 60_000)),
        })),
    })

    const emitter: Shared["emitters"][number] = (event) => {
      void registration.events.emit(event.name, plain(event.data) as never).catch(() => undefined)
    }
    shared.emitters.push(emitter)

    if (!shared.runner || shared.runnerBuild !== BUILD) {
      shared.runner?.stop()
      shared.runner = new AgentMerge(
        live,
        async () => (live() ? loadSettings(live()!) : defaults({})),
        (job) => {
          if (job.directory) shared.branches.delete(job.directory)
          if (job.status === "merged") shared.inbox = undefined
          emit("agentMerge", { job })
        },
      )
      shared.runnerBuild = BUILD
      shared.runner.start()
    }

    // Tools that let an agent see and change the panel. Every change asks first: OpenCode's base rule allows any
    // action, so each agent gets an ask rule per change, which the user's own rules and Always approvals override.
    const toolApi: ToolApi = {
      repositories: async () => (await repositories(ctx)).repos,
      settings: () => loadSettings(ctx),
      sessions: (archived) => sessionEntries(ctx, archived),
      pulls: (heads) => branchPullsCached(heads, false),
      listRepo: async (repo, listed) => {
        await listRepository(ctx, repo, listed)
        invalidate({ scope: "repos", repo })
      },
      addFolder: (directory) => addFolder(ctx, directory),
      archive: async (sessionID, archived) => {
        await ctx.session.update({ sessionID, archived })
        invalidate({ scope: "sessions" })
      },
      prepare: (input) => prepareForAgent(ctx, input),
      emit: ((name: "open" | "prepared", data: OpenEvent | PreparedEvent) =>
        name === "open" ? emit("open", data as OpenEvent) : emit("prepared", data as PreparedEvent)) as ToolApi["emit"],
      ask: (request) => ctx.permission.assert(request),
    }
    await ctx.tool.transform((editor) => {
      for (const tool of panelTools(toolApi)) editor.add(tool)
    })

    // The skill that tells agents when to move work from a chat into a session of its repository, and how.
    await addSkill(ctx).catch((error) => console.warn(`github-app: the github-app-sessions skill wasn't added: ${errorMessage(error)}`))

    await ctx.agent.transform((editor) => {
      const build = editor.get("build")
      editor.update("autopilot", (agent) => {
        agent.name = "Autopilot" as typeof agent.name
        agent.description = "Works on its own until the task is done: never stops to ask questions."
        agent.mode = "primary"
        agent.hidden = false
        agent.system = AUTOPILOT_SYSTEM
        agent.permissions = [
          ...(build?.permissions ?? [{ action: "*", resource: "*", effect: "allow" as const }]),
          { action: "question", resource: "*", effect: "deny" as const },
        ]
      })
      for (const agent of editor.list()) editor.update(agent.id, (value) => void (value.permissions = askForChanges(value.permissions)))
    })

    const requirePull = async (sessionID: string) => {
      const directory = await sessionDirectory(ctx, sessionID)
      const status = await branchStatus(directory, true)
      if (!status.pull) throw new CommandError(`No open pull request for ${status.branch ? `branch ${status.branch}` : "this session"}`, "no_pull")
      return { directory, status, pull: status.pull }
    }

    const command = (
      name: string,
      description: string,
      run: (sessionID: string, text: string, delivery: "steer" | "queue") => Promise<void>,
    ) => ({
      name,
      description,
      execute: async (input: { sessionID: string; prompt: { text: string }; delivery: "steer" | "queue" }) => {
        try {
          await run(input.sessionID, input.prompt.text.trim(), input.delivery)
        } catch (error) {
          await note(ctx, input.sessionID, `GitHub: ${errorMessage(error)}`)
        }
      },
    })

    await ctx.command.transform((editor) => {
      editor.add(
        command("github-fix-checks", "Ask the agent to fix the failing checks of this branch's pull request", async (sessionID, _text, delivery) => {
          const { directory, pull } = await requirePull(sessionID)
          const text = await buildPrompt({ repo: pull.repo, number: pull.number, intent: "fix-checks", directory })
          await ctx.session.prompt({ sessionID, text, delivery })
        }),
      )
      editor.add(
        command("github-address-feedback", "Ask the agent to address the review comments on this branch's pull request", async (sessionID, _text, delivery) => {
          const { directory, pull } = await requirePull(sessionID)
          const text = await buildPrompt({ repo: pull.repo, number: pull.number, intent: "address-feedback", directory })
          await ctx.session.prompt({ sessionID, text, delivery })
        }),
      )
      editor.add(
        command("github-review", "Review this branch's pull request, or #number, with the agent", async (sessionID, text, delivery) => {
          const directory = await sessionDirectory(ctx, sessionID)
          const number = Number(text.match(/#?(\d+)/)?.[1])
          const repo = (await repoOf(directory))?.repo
          const ref = number && repo ? { repo, number } : (await requirePull(sessionID)).pull
          const prompt = await buildPrompt({ repo: ref.repo, number: ref.number, intent: "review", directory })
          await ctx.session.prompt({ sessionID, text: prompt, delivery })
        }),
      )
      editor.add(
        command("github-create-pr", "Push this branch and open a pull request with a generated description (add 'draft' for a draft)", async (sessionID, text) => {
          const directory = await sessionDirectory(ctx, sessionID)
          const draft = await draftPull(ctx, directory)
          const created = await createPull(ctx, { directory, title: draft.title, body: draft.body, base: draft.base, draft: /\bdraft\b/i.test(text) })
          await note(ctx, sessionID, `Opened pull request ${created.repo}#${created.number}: ${created.url}`)
        }),
      )
      editor.add(
        command("github-agent-merge", "Turn on Agent Merge for this branch's pull request ('off' turns it off)", async (sessionID, text) => {
          const { directory, pull } = await requirePull(sessionID)
          if (/\boff\b/i.test(text)) {
            await shared.runner?.disable(pull)
            await note(ctx, sessionID, `Agent Merge is off for ${pull.repo}#${pull.number}.`)
            return
          }
          const job = await shared.runner!.enable({ repo: pull.repo, number: pull.number, sessionID, directory })
          await note(ctx, sessionID, `Agent Merge is on for ${pull.repo}#${pull.number}: it fixes failing checks and review feedback in this session, then merges with ${job.method} when everything passes.`)
        }),
      )
      editor.add(
        command("github-issue", "Bring a GitHub issue (#number or URL) into this session", async (sessionID, text, delivery) => {
          const directory = await sessionDirectory(ctx, sessionID)
          const url = text.match(/github\.com\/([^/\s]+\/[^/\s]+)\/issues\/(\d+)/)
          const repo = url?.[1] ?? (await repoOf(directory))?.repo
          const number = Number(url?.[2] ?? text.match(/#?(\d+)/)?.[1])
          if (!repo || !number) throw new CommandError("Give an issue number, like /github-issue 42", "invalid")
          const issue = await github.issueDetail({ repo, number })
          const branch = (await currentBranch(directory)) ?? "HEAD"
          await ctx.session.prompt({ sessionID, text: issuePrompt(issue, { branch, base: branch }), delivery })
          await setLink(ctx, { repo, number }, { directory, branch, sessionID, updatedAt: Date.now() })
        }),
      )
    })

    // In a session in a GitHub repository, agents learn to offer a pull request or an issue as a button in their reply.
    const repositorySessions = new Map<string, Promise<boolean>>()
    const inGitHubRepository = (sessionID: string) => {
      let known = repositorySessions.get(sessionID)
      if (!known) {
        known = sessionDirectory(ctx, sessionID)
          .then(async (directory) => !!(await repoOf(directory)))
          .catch(() => false)
        repositorySessions.set(sessionID, known)
      }
      return known
    }
    await ctx.session.hook("context", async (input) => {
      if (await inGitHubRepository(input.sessionID)) offerChatActions(input.system)
    })

    await ctx.session.hook("experimental.idle", async ({ sessionID }) => {
      await shared.runner?.poke(sessionID)
      const directory = await sessionDirectory(ctx, sessionID).catch(() => undefined)
      if (directory && shared.branches.has(directory)) {
        shared.branches.delete(directory)
        emit("changed", { scope: "branch", directory })
      }
    })

    void rememberCheckout(ctx, ctx.location.project.canonical).catch(() => undefined)

    return async () => {
      shared.contexts = shared.contexts.filter((item) => item !== ctx)
      shared.emitters = shared.emitters.filter((item) => item !== emitter)
      if (!shared.contexts.length) {
        shared.runner?.stop()
        shared.runner = undefined
        shared.runnerBuild = undefined
      }
    }
  },
})

export type { SessionMode }
