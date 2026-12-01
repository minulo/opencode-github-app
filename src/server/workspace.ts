import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import type { Plugin } from "@opencode/plugin"
import type { ItemRef, NewSessionInput, SessionLink, SessionMode, Settings, StartInput, StartResult } from "../shared/types"
import { itemKey } from "../shared/types"
import { chooseCheckout, isParked } from "./checkouts"
import { CommandError, gh, git, gitOk, run, resolveGh } from "./exec"
import { defaultBranch, issueDetail, pullDetail } from "./github"
import { issuePrompt, pullReviewPrompt, pullWorkPrompt } from "./prompts"
import { canonicalRoots, cloneTarget, currentBranch, expandHome, isCheckoutOf, remotes, repoOf, rootCommits, scanCached, slug, worktrees } from "./repos"

type Context = Plugin.Context

export async function getLink(ctx: Context, ref: ItemRef) {
  const value = await ctx.storage.get(`link/${itemKey(ref)}`)
  return value && typeof value === "object" ? (value as unknown as SessionLink) : undefined
}

export async function setLink(ctx: Context, ref: ItemRef, link: SessionLink) {
  await ctx.storage.set(`link/${itemKey(ref)}`, link as unknown as Parameters<Context["storage"]["set"]>[1])
}

export async function allLinks(ctx: Context) {
  const links: Record<string, SessionLink> = {}
  let after: string | undefined
  for (let page = 0; page < 20; page++) {
    const result = await ctx.storage.scan({ prefix: "link/", after, limit: 200 })
    for (const entry of result.entries) {
      if (entry.value && typeof entry.value === "object") links[entry.key.slice(5)] = entry.value as unknown as SessionLink
    }
    if (!result.next) break
    after = result.next
  }
  return links
}

/** The links whose worktree is still on disk: a link stays stored when its worktree is removed. */
export function liveLinks(links: Record<string, SessionLink>) {
  return Object.fromEntries(Object.entries(links).filter(([, link]) => existsSync(link.directory)))
}

/** The local checkout of `repo` to work in: the one used before or one under the search roots, or undefined. */
export async function findLocal(ctx: Context, repo: string, settings: Settings) {
  const stored = await ctx.storage.get(`repo/${repo}`)
  const remembered = typeof stored === "string" && (await isCheckoutOf(stored, repo)) ? stored : undefined
  const roots = canonicalRoots(settings.searchRoots)
  if (remembered && !isParked(remembered, roots)) return remembered
  for (const force of [false, true]) {
    const candidates: string[] = []
    for (const candidate of scanCached(settings.searchRoots, force).get(repo) ?? []) {
      if (await isCheckoutOf(candidate, repo)) candidates.push(candidate)
    }
    const chosen = chooseCheckout(candidates, remembered, roots)
    if (chosen) {
      if (chosen !== stored) await ctx.storage.set(`repo/${repo}`, chosen)
      return chosen
    }
  }
  return undefined
}

export async function rememberCheckout(ctx: Context, directory: string) {
  try {
    if (!statSync(join(directory, ".git")).isDirectory()) return
  } catch {
    return
  }
  const context = await repoOf(directory)
  for (const repo of context?.candidates ?? []) {
    const known = await ctx.storage.get(`repo/${repo}`)
    if (typeof known !== "string" || !existsSync(known)) await ctx.storage.set(`repo/${repo}`, directory)
  }
}

async function requireLocal(ctx: Context, repo: string, settings: Settings) {
  const here = ctx.location.project.canonical
  if (await isCheckoutOf(here, repo)) return here
  const local = await findLocal(ctx, repo, settings)
  if (local) return local
  throw new CommandError(
    `${repo} isn't cloned on this machine. Clone it into ${cloneTarget(repo, settings.cloneRoot)} to start a session.`,
    "repo_not_found",
  )
}

async function remoteFor(directory: string, repo: string) {
  const list = await remotes(directory)
  return list.find((remote) => remote.repo === repo)?.name ?? (await repoOf(directory))?.remote ?? "origin"
}

function samePath(a: string, b: string) {
  try {
    return realpathSync.native(a) === realpathSync.native(b)
  } catch {
    return false
  }
}

/**
 * A new worktree of `local`, detached at `start`. Created through OpenCode when this plugin instance runs at the
 * checkout's project, so it shows in the project's worktrees; with git otherwise.
 */
export async function createWorktree(ctx: Context, local: string, name: string, start: string) {
  const projectID = samePath(ctx.location.project.canonical, local) ? ctx.location.project.id : undefined
  if (projectID) {
    const created = await ctx.worktree.create({ projectID, name, branch: start }).catch(() => undefined)
    if (created) return created.directory
  }
  const roots = await rootCommits(local)
  const root = join(homedir(), ".local/share/opencode/worktree", (projectID ?? roots[0] ?? "local").slice(0, 6))
  let directory = join(root, name)
  for (let suffix = 2; existsSync(directory); suffix++) directory = join(root, `${name}-${suffix}`)
  mkdirSync(dirname(directory), { recursive: true })
  await git(local, ["worktree", "add", "--detach", directory, start])
  if (projectID) await ctx.worktree.refresh({ projectID }).catch(() => undefined)
  return directory
}

const branchExists = async (local: string, branch: string) =>
  !!(await gitOk(local, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]))

/**
 * A worktree and branch for a session that isn't tied to an issue or a pull request. A new session gets a branch of
 * its own, numbered when the name is taken, because a branch that exists may hold another session's work. A branch
 * the caller asks for by name is used as it is: in the worktree that has it open, or in a new one.
 */
export async function prepareSession(ctx: Context, local: string, input: { name: string; branch?: string; start: string }) {
  const name = input.name.replace(/[/\\]/g, "-")
  if (input.branch) {
    const open = (await worktrees(local)).find((entry) => entry.branch === input.branch)
    if (open) return { directory: open.directory, branch: input.branch, reused: true }
    const exists = await branchExists(local, input.branch)
    const directory = await createWorktree(ctx, local, name, exists ? input.branch : input.start)
    await git(directory, exists ? ["switch", input.branch] : ["switch", "-c", input.branch])
    return { directory, branch: input.branch, reused: false }
  }
  let branch = name
  for (let suffix = 2; await branchExists(local, branch); suffix++) branch = `${name}-${suffix}`
  const directory = await createWorktree(ctx, local, branch, input.start)
  await git(directory, ["switch", "-c", branch])
  return { directory, branch, reused: false }
}

/** The command that pushes the worktree's branch to the pull request. */
async function pushCommand(directory: string, branch: string, headRef: string) {
  if (branch === headRef) return "git push"
  const remote = (await gitOk(directory, ["config", `branch.${branch}.remote`])) || "origin"
  return `git push ${remote} HEAD:${headRef}`
}

async function prepareIssue(ctx: Context, input: StartInput, settings: Settings) {
  const local = await requireLocal(ctx, input.repo, settings)
  const [issue, base, remote] = await Promise.all([
    issueDetail(input),
    defaultBranch(input.repo),
    remoteFor(local, input.repo),
  ])
  const branch = `${settings.branchPrefix}${issue.number}-${slug(issue.title, 36)}`
  const checkedOut = (await worktrees(local)).find((entry) => entry.branch === branch)
  if (checkedOut) {
    return { directory: checkedOut.directory, branch, prompt: issuePrompt(issue, { branch, base: `${remote}/${base}` }), title: `#${issue.number} ${issue.title}`, reused: true }
  }
  await git(local, ["fetch", remote, base], { timeout: 180_000 })
  const exists = !!(await gitOk(local, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]))
  const directory = await createWorktree(ctx, local, branch.replace(/[/\\]/g, "-"), exists ? branch : `${remote}/${base}`)
  await git(directory, exists ? ["switch", branch] : ["switch", "-c", branch])
  return {
    directory,
    branch,
    prompt: issuePrompt(issue, { branch, base: `${remote}/${base}` }),
    title: `#${issue.number} ${issue.title}`,
    reused: false,
  }
}

async function preparePull(ctx: Context, input: StartInput, settings: Settings) {
  const local = await requireLocal(ctx, input.repo, settings)
  const [pull, remote] = await Promise.all([pullDetail(input), remoteFor(local, input.repo)])
  const title = input.intent === "review" ? `Review #${pull.number} ${pull.title}` : `#${pull.number} ${pull.title}`
  const alias = `pr-${pull.number}-${slug(pull.headRef, 30)}`
  const existing = (await worktrees(local)).find(
    (entry) => entry.directory !== local && (entry.branch === pull.headRef || entry.branch === alias),
  )
  if (existing?.branch) {
    await gitOk(existing.directory, ["pull", "--ff-only"])
    const push = await pushCommand(existing.directory, existing.branch, pull.headRef)
    const prompt = input.intent === "review" ? pullReviewPrompt(pull) : pullWorkPrompt(pull, { branch: existing.branch, push })
    return { directory: existing.directory, branch: existing.branch, prompt, title, reused: true }
  }
  await git(local, ["fetch", remote, pull.baseRef], { timeout: 180_000 })
  const directory = await createWorktree(ctx, local, alias, `${remote}/${pull.baseRef}`)
  const checkout = await run(resolveGh(), ["pr", "checkout", String(pull.number), "--repo", input.repo], {
    cwd: directory,
    timeout: 180_000,
  })
  if (checkout.code !== 0) {
    await gh(["pr", "checkout", String(pull.number), "--repo", input.repo, "--branch", alias, "--force"], {
      cwd: directory,
      timeout: 180_000,
    })
  }
  const branch = (await currentBranch(directory)) ?? alias
  const push = await pushCommand(directory, branch, pull.headRef)
  const prompt = input.intent === "review" ? pullReviewPrompt(pull) : pullWorkPrompt(pull, { branch, push })
  return { directory, branch, prompt, title, reused: false }
}

/**
 * Prepares an isolated worktree for an issue or a pull request and opens a session in it. The item's context comes
 * back as the prompt for the session's composer: nothing runs until the user sends it.
 */
export async function start(ctx: Context, input: StartInput, settings: Settings): Promise<StartResult> {
  const prepared = input.kind === "issue" ? await prepareIssue(ctx, input, settings) : await preparePull(ctx, input, settings)
  return launch(ctx, input, prepared, settings)
}

type Prepared = { directory: string; branch: string; prompt: string; title: string; reused: boolean }

/**
 * Opens the session of a prepared worktree and remembers which issue or pull request it belongs to. Its prompt is not
 * sent: the panel puts it in the session's composer.
 */
export async function launch(ctx: Context, input: StartInput, prepared: Prepared, settings: Settings): Promise<StartResult> {
  // The session is created here, not as an app draft: that is what ties it to the worktree. A draft opened through
  // the app for the same directory runs in the project's main checkout (OpenCode 2.4.2).
  const session = await ctx.session.create({
    title: prepared.title,
    agent: input.agent ?? (input.intent === "review" ? "plan" : settings.sessionAgent),
    location: { directory: prepared.directory },
    metadata: {
      "github-app": { repo: input.repo, number: input.number, kind: input.kind, intent: input.intent ?? "work" },
    },
  })
  await setLink(ctx, input, { directory: prepared.directory, branch: prepared.branch, sessionID: session.id, updatedAt: Date.now() })
  return { ...prepared, sessionID: session.id }
}

/** Opens a session in a repository's checkout or worktree. Its first prompt waits in the composer: nothing is sent. */
export async function createRepoSession(
  ctx: Context,
  input: { repo: string; directory: string; title: string; agent?: SessionMode; model?: NewSessionInput["model"] },
  settings: Settings,
) {
  const session = await ctx.session.create({
    title: input.title,
    agent: input.agent ?? settings.sessionAgent,
    model: input.model,
    location: { directory: input.directory },
    metadata: { "github-app": { repo: input.repo, kind: "repo" } },
  })
  return session.id
}

/** The folder new chats run in, made if it is missing. Its full path comes back. */
export async function chatsFolder(settings: Pick<Settings, "chatsFolder">) {
  const directory = resolve(expandHome(settings.chatsFolder))
  await mkdir(directory, { recursive: true })
  return { directory }
}

export { cloneTarget }
