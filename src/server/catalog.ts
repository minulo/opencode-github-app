import type { RepoEntry } from "../shared/types"

/** GitHub's record of a repository, with the name it was asked for: a renamed repository answers to its old name. */
export type Lookup = { requested: string; entry: RepoEntry }

export type CatalogInput = {
  /** Your repositories and the ones you contribute to. */
  remote: readonly RepoEntry[]
  /** Records of cloned repositories that aren't in `remote`. */
  lookups: readonly Lookup[]
  /** The checkout of each cloned repository, by the name in the checkout's remote URL. */
  local: ReadonlyMap<string, string>
  /** The current branch of each checkout, by the same name. */
  branches: ReadonlyMap<string, string | undefined>
  pinned: readonly string[]
  /** The repository of every issue or pull request that has a session. */
  linked: readonly string[]
}

/** The repositories to show: GitHub's and the ones on this machine, merged into one row each. */
export function buildCatalog(input: CatalogInput): RepoEntry[] {
  const byRepo = new Map<string, RepoEntry>()
  const add = (entry: RepoEntry) => {
    const known = byRepo.get(entry.repo)
    if (!known) return byRepo.set(entry.repo, { ...entry, sources: [...entry.sources] })
    for (const source of entry.sources) if (!known.sources.includes(source)) known.sources.push(source)
  }
  for (const entry of input.remote) add(entry)
  /** The current name of each cloned repository: GitHub answers a lookup of an old name with the renamed repository. */
  const current = new Map<string, string>()
  for (const { requested, entry } of input.lookups) {
    current.set(requested, entry.repo)
    add(entry)
  }
  for (const [name, directory] of input.local) {
    const repo = current.get(name) ?? name
    if (!byRepo.has(repo))
      byRepo.set(repo, {
        repo,
        url: `https://github.com/${repo}`,
        isPrivate: false,
        isFork: false,
        isArchived: false,
        sources: [],
        pinned: false,
        sessions: 0,
      })
    const entry = byRepo.get(repo)!
    entry.local ??= { directory, branch: input.branches.get(name) }
    if (!entry.sources.includes("local")) entry.sources.push("local")
  }
  for (const name of input.linked) {
    const entry = byRepo.get(current.get(name) ?? name)
    if (entry) entry.sessions++
  }
  for (const entry of byRepo.values()) entry.pinned = input.pinned.includes(entry.repo)
  return [...byRepo.values()].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      Number(!!b.local) - Number(!!a.local) ||
      (b.pushedAt ?? "").localeCompare(a.pushedAt ?? ""),
  )
}
