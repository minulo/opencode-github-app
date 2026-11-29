import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { basename, join, resolve } from "node:path"
import { CommandError, gh, git, gitOk } from "./exec"

const home = homedir()

export function expandHome(path: string) {
  return path === "~" ? home : path.replace(/^~(?=\/)/, home)
}

/** `owner/name` of a GitHub remote URL, or undefined for other hosts. */
export function parseRemote(url: string): string | undefined {
  const match =
    url.match(/^(?:https?:\/\/)(?:[^@/]+@)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/) ??
    url.match(/^(?:ssh:\/\/)?git@github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/)
  if (!match) return undefined
  return `${match[1]}/${match[2]}`
}

export type Remote = { name: string; url: string; repo: string }

function parseConfigRemotes(config: string): Remote[] {
  const remotes: Remote[] = []
  let current: string | undefined
  for (const line of config.split("\n")) {
    const section = line.match(/^\s*\[remote\s+"([^"]+)"\]\s*$/)
    if (section) {
      current = section[1]
      continue
    }
    if (/^\s*\[/.test(line)) {
      current = undefined
      continue
    }
    const url = current ? line.match(/^\s*url\s*=\s*(\S+)\s*$/) : null
    const repo = url ? parseRemote(url[1]) : undefined
    if (current && url && repo) remotes.push({ name: current, url: url[1], repo })
  }
  return remotes
}

export async function remotes(directory: string): Promise<Remote[]> {
  const output = await gitOk(directory, ["remote", "-v"])
  if (!output) return []
  const seen = new Set<string>()
  return output.split("\n").flatMap((line) => {
    const match = line.match(/^(\S+)\s+(\S+)\s+\(fetch\)$/)
    const repo = match ? parseRemote(match[2]) : undefined
    if (!match || !repo || seen.has(match[1])) return []
    seen.add(match[1])
    return [{ name: match[1], url: match[2], repo }]
  })
}

export type RepoContext = {
  /** The base repository: where issues and pull requests live. */
  repo: string
  /** The remote that points at the base repository. */
  remote: string
  /** Candidate base repositories, most likely first. */
  candidates: string[]
  /** Owners of every remote, to recognize pull requests opened from a fork. */
  owners: string[]
}

const repoCache = new Map<string, { value: RepoContext | undefined; at: number }>()

/** The GitHub repository of a checkout, following gh's choice of base remote. */
export async function repoOf(directory: string): Promise<RepoContext | undefined> {
  const cached = repoCache.get(directory)
  if (cached && Date.now() - cached.at < 60_000) return cached.value
  const list = await remotes(directory)
  let value: RepoContext | undefined
  if (list.length) {
    const resolved = await gitOk(directory, ["config", "--get-regexp", "^remote\\..*\\.gh-resolved$"])
    const base = resolved
      ?.split("\n")
      .map((line) => line.match(/^remote\.(.+)\.gh-resolved\s+base$/)?.[1])
      .find(Boolean)
    const rank = (remote: Remote) =>
      remote.name === base ? 0 : remote.name === "upstream" ? 1 : remote.name === "origin" ? 2 : 3
    const sorted = [...list].sort((a, b) => rank(a) - rank(b))
    value = {
      repo: sorted[0].repo,
      remote: sorted[0].name,
      candidates: [...new Set(sorted.map((remote) => remote.repo))],
      owners: [...new Set(list.map((remote) => remote.repo.split("/")[0]))],
    }
  }
  repoCache.set(directory, { value, at: Date.now() })
  return value
}

export async function currentBranch(directory: string) {
  const branch = await gitOk(directory, ["rev-parse", "--abbrev-ref", "HEAD"])
  return branch && branch !== "HEAD" ? branch : undefined
}

export async function topLevel(directory: string) {
  return gitOk(directory, ["rev-parse", "--show-toplevel"])
}

const skip = new Set(["node_modules", "Library", "Applications", "Pictures", "Music", "Movies", "venv", ".venv", "vendor", "target", "dist", "build"])

/** Main checkouts (not linked worktrees) under the search roots, by repository. */
export function scan(roots: readonly string[], depth = 3): Map<string, string[]> {
  const found = new Map<string, string[]>()
  const visit = (directory: string, level: number) => {
    let entries: string[]
    try {
      entries = readdirSync(directory)
    } catch {
      return
    }
    if (entries.includes(".git")) {
      const gitPath = join(directory, ".git")
      try {
        if (statSync(gitPath).isDirectory()) {
          const config = readFileSync(join(gitPath, "config"), "utf8")
          for (const remote of parseConfigRemotes(config)) {
            const list = found.get(remote.repo) ?? []
            if (!list.includes(directory)) list.push(directory)
            found.set(remote.repo, list)
          }
        }
      } catch {}
      return
    }
    if (level >= depth) return
    for (const entry of entries) {
      if (entry.startsWith(".") || skip.has(entry)) continue
      const child = join(directory, entry)
      try {
        if (statSync(child).isDirectory()) visit(child, level + 1)
      } catch {}
    }
  }
  for (const path of canonicalRoots(roots)) visit(path, 0)
  return found
}

/**
 * The search roots that exist, as the file system spells them and each once: on a case-insensitive disk `~/code` and
 * `~/Code` are one folder, and its real spelling is the one sessions and projects use.
 */
export function canonicalRoots(roots: readonly string[]) {
  const paths = new Set<string>()
  for (const root of roots) {
    try {
      paths.add(realpathSync.native(resolve(expandHome(root))))
    } catch {}
  }
  return [...paths]
}

let scanCache: { roots: string; at: number; value: Map<string, string[]> } | undefined

export function scanCached(roots: readonly string[], force = false) {
  const key = roots.join("\n")
  if (!force && scanCache && scanCache.roots === key && Date.now() - scanCache.at < 10 * 60_000) return scanCache.value
  const value = scan(roots)
  scanCache = { roots: key, at: Date.now(), value }
  return value
}

export function forgetScan() {
  scanCache = undefined
}

/** Where `gh repo clone` puts a repository under the clone root, avoiding existing directories. */
export function cloneTarget(repo: string, cloneRoot: string) {
  const [owner, name] = repo.split("/")
  const root = resolve(expandHome(cloneRoot))
  const plain = join(root, name)
  return existsSync(plain) ? join(root, `${owner}-${name}`) : plain
}

export async function clone(repo: string, cloneRoot: string) {
  const target = cloneTarget(repo, cloneRoot)
  if (existsSync(target)) throw new CommandError(`${target} already exists`, "exists")
  await gh(["repo", "clone", repo, target], { timeout: 15 * 60_000 })
  repoCache.delete(target)
  forgetScan()
  return target
}

/** Whether a directory is still a checkout of `repo`. */
export async function isCheckoutOf(directory: string, repo: string) {
  if (!existsSync(directory)) return false
  const context = await repoOf(directory)
  return !!context?.candidates.includes(repo)
}

export function slug(text: string, max = 40) {
  const value = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "")
  return value || "work"
}

export async function rootCommits(directory: string) {
  const roots = await gitOk(directory, ["rev-list", "--max-parents=0", "HEAD"])
  return (roots ?? "").split("\n").filter(Boolean).sort()
}

export type WorktreeEntry = { directory: string; branch?: string; head?: string; detached: boolean }

export async function worktrees(directory: string): Promise<WorktreeEntry[]> {
  const output = await gitOk(directory, ["worktree", "list", "--porcelain"])
  if (!output) return []
  return output.split("\n\n").flatMap((block): WorktreeEntry[] => {
    const lines = block.split("\n")
    const path = lines.find((line) => line.startsWith("worktree "))?.slice(9)
    if (!path) return []
    return [
      {
        directory: path,
        branch: lines.find((line) => line.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, ""),
        head: lines.find((line) => line.startsWith("HEAD "))?.slice(5),
        detached: lines.includes("detached"),
      },
    ]
  })
}

export function displayName(directory: string) {
  return basename(directory)
}
