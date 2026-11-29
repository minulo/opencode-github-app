/**
 * Folder names people park old copies in. A checkout under one of them is only used when the repository has no other
 * checkout, so a stale clone never shadows the one being worked in.
 */
const PARKED = /^(?:_*to[-_ ]?(?:delete|remove)|_*delete[d]?|\.?trash(?:es)?|archives?|archived|backups?|old|tmp|temp)$/i

const segments = (path: string) => path.split(/[\\/]/).filter(Boolean)

/**
 * Whether a checkout sits in a folder for old copies. Only the folders between a search root and the checkout count:
 * the ones above the root say nothing about where the checkout was put, and the checkout's own folder is the
 * repository's name.
 */
export function isParked(directory: string, roots: readonly string[] = []) {
  const path = segments(directory)
  const root = roots
    .map(segments)
    .filter((candidate) => candidate.length <= path.length && candidate.every((segment, index) => segment === path[index]))
    .sort((a, b) => b.length - a.length)[0]
  return path.slice(root?.length ?? 0, -1).some((segment) => PARKED.test(segment))
}

/** Checkouts of one repository, best first: working checkouts in the order found, then parked copies. */
export function rankCheckouts(directories: readonly string[], roots: readonly string[] = []): string[] {
  return [
    ...directories.filter((directory) => !isParked(directory, roots)),
    ...directories.filter((directory) => isParked(directory, roots)),
  ]
}

/**
 * The checkout to use for a repository, given the ones found on disk and the one used before. The one used before
 * wins, unless it is a parked copy and a working checkout exists.
 */
export function chooseCheckout(
  directories: readonly string[],
  remembered: string | undefined,
  roots: readonly string[] = [],
): string | undefined {
  const known = remembered ? [remembered, ...directories.filter((directory) => directory !== remembered)] : directories
  return rankCheckouts(known, roots)[0]
}
