import { spawn } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, join } from "node:path"

export class CommandError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly stderr = "",
  ) {
    super(message)
  }
}

export type RunOptions = {
  cwd?: string
  input?: string
  signal?: AbortSignal
  timeout?: number
}

export type RunResult = { stdout: string; stderr: string; code: number }

const home = homedir()

const extraPath = ["/opt/homebrew/bin", "/usr/local/bin", join(home, ".local/bin"), "/usr/bin", "/bin", "/usr/sbin"]

/**
 * Where child processes look for tools: the PATH, then the usual locations of gh and git. On a Mac, /usr/bin/git only
 * starts the git inside Xcode, and after an Xcode update that one refuses to run until its new licence is accepted. So
 * a folder with another git goes first: one from the list, or else that of Apple's Command Line Tools. gh finds its git
 * the same way.
 */
export function toolFolders(
  path: string,
  platform: NodeJS.Platform = process.platform,
  exists: (file: string) => boolean = existsSync,
): string[] {
  const folders = [...new Set([...path.split(delimiter).filter(Boolean), ...extraPath])]
  if (platform !== "darwin") return folders
  const other = [...folders.filter((folder) => folder !== "/usr/bin"), "/Library/Developer/CommandLineTools/usr/bin"]
    .find((folder) => exists(join(folder, "git")))
  return other ? [...new Set([other, ...folders])] : folders
}

/**
 * The environment for child processes. Desktop apps start with a minimal PATH, so toolFolders adds to it, and every tool
 * stays non-interactive.
 */
export function childEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH: toolFolders(process.env.PATH ?? "").join(delimiter),
    GH_PROMPT_DISABLED: "1",
    GH_NO_UPDATE_NOTIFIER: "1",
    GH_SPINNER_DISABLED: "1",
    NO_COLOR: "1",
    CLICOLOR: "0",
    GIT_TERMINAL_PROMPT: "0",
    GIT_PAGER: "cat",
    PAGER: "cat",
  }
}

export function run(file: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: childEnv(),
      stdio: ["pipe", "pipe", "pipe"],
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener("abort", abort)
      fn()
    }
    const abort = () => {
      child.kill("SIGTERM")
      finish(() => reject(new CommandError("Cancelled", "cancelled")))
    }
    const timer = setTimeout(() => {
      child.kill("SIGTERM")
      finish(() => reject(new CommandError(`${file} ${args[0] ?? ""} timed out`, "timeout")))
    }, options.timeout ?? 120_000)
    options.signal?.addEventListener("abort", abort, { once: true })
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk))
    child.on("error", (error) => finish(() => reject(new CommandError(error.message, "spawn_failed"))))
    child.on("close", (code) =>
      finish(() =>
        resolve({
          stdout: Buffer.concat(stdout).toString("utf8"),
          stderr: Buffer.concat(stderr).toString("utf8"),
          code: code ?? 1,
        }),
      ),
    )
    child.stdin.on("error", () => {})
    child.stdin.end(options.input ?? "")
  })
}

function onPath(name: string) {
  for (const dir of childEnv().PATH!.split(delimiter)) {
    const candidate = join(dir, name)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

/** gh from the GitHub Copilot app's cache, newest version first. */
function copilotAppGh() {
  const caches = join(home, "Library/Caches")
  if (!existsSync(caches)) return []
  return readdirSync(caches)
    .filter((name) => name.startsWith("copilot-desktop-gh-"))
    .sort()
    .reverse()
    .map((name) => join(caches, name, "gh"))
}

let ghPath: string | undefined
let ghOverride: string | undefined

export function setGhOverride(path: string | undefined) {
  ghOverride = path ? path.replace(/^~(?=\/)/, home) : undefined
  ghPath = undefined
}

export function resolveGh(): string {
  if (ghPath) return ghPath
  const candidates = [
    ghOverride,
    onPath("gh"),
    "/opt/homebrew/bin/gh",
    "/usr/local/bin/gh",
    join(home, ".local/bin/gh"),
    "/home/linuxbrew/.linuxbrew/bin/gh",
    ...copilotAppGh(),
  ]
  const found = candidates.find((candidate): candidate is string => !!candidate && existsSync(candidate))
  if (!found)
    throw new CommandError(
      "The GitHub CLI (gh) was not found. Install it from https://cli.github.com and run `gh auth login`.",
      "gh_missing",
    )
  ghPath = found
  return found
}

function failure(result: RunResult, fallback: string) {
  const text = (result.stderr || result.stdout).trim()
  const message = text.split("\n").slice(-6).join("\n") || fallback
  const lower = text.toLowerCase()
  const code = lower.includes("auth login") || lower.includes("not logged")
    ? "gh_auth"
    : lower.includes("could not resolve to a repository") || lower.includes("not found")
      ? "not_found"
      : "command_failed"
  return new CommandError(message, code, result.stderr)
}

export async function gh(args: readonly string[], options: RunOptions = {}) {
  const result = await run(resolveGh(), args, options)
  if (result.code !== 0) throw failure(result, `gh ${args[0]} failed`)
  return result.stdout
}

export async function ghJson<T>(args: readonly string[], options: RunOptions = {}): Promise<T> {
  const stdout = await gh(args, options)
  return JSON.parse(stdout) as T
}

export async function git(directory: string, args: readonly string[], options: Omit<RunOptions, "cwd"> = {}) {
  const result = await run(onPath("git") ?? "git", args, { ...options, cwd: directory })
  if (result.code !== 0) throw failure(result, `git ${args[0]} failed`)
  return result.stdout.trim()
}

export async function gitOk(directory: string, args: readonly string[]) {
  const result = await run(onPath("git") ?? "git", args, { cwd: directory, timeout: 30_000 }).catch(() => undefined)
  return result?.code === 0 ? result.stdout.trim() : undefined
}

type GraphqlResponse<T> = { data?: T; errors?: Array<{ message: string; type?: string }> }

export async function graphql<T>(query: string, variables: Record<string, unknown>, options: RunOptions = {}) {
  const result = await run(resolveGh(), ["api", "graphql", "--input", "-"], {
    ...options,
    input: JSON.stringify({ query, variables }),
  })
  let response: GraphqlResponse<T> | undefined
  try {
    response = JSON.parse(result.stdout) as GraphqlResponse<T>
  } catch {
    throw failure(result, "GitHub GraphQL request failed")
  }
  if (!response.data) {
    const message = response.errors?.map((error) => error.message).join("\n")
    throw message ? new CommandError(message, "graphql") : failure(result, "GitHub returned no data")
  }
  return response.data
}

export async function rest<T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
  options: RunOptions = {},
): Promise<T> {
  const args = ["api", "-X", method, "-H", "Accept: application/vnd.github+json", path]
  if (body !== undefined) args.push("--input", "-")
  const result = await run(resolveGh(), args, { ...options, input: body === undefined ? undefined : JSON.stringify(body) })
  if (result.code !== 0) {
    try {
      const parsed = JSON.parse(result.stdout) as { message?: string; errors?: Array<{ message?: string } | string> }
      const details = (parsed.errors ?? []).map((error) => (typeof error === "string" ? error : error.message)).filter(Boolean)
      if (parsed.message) throw new CommandError([parsed.message, ...details].join(": "), "github_api", result.stderr)
    } catch (error) {
      if (error instanceof CommandError) throw error
    }
    throw failure(result, `GitHub API ${method} ${path} failed`)
  }
  return (result.stdout.trim() ? JSON.parse(result.stdout) : undefined) as T
}

/** Every page of a REST list endpoint, flattened. */
export async function restPages<T>(path: string, options: RunOptions = {}): Promise<T[]> {
  const pages = await ghJson<T[][]>(["api", "--paginate", "--slurp", "-H", "Accept: application/vnd.github+json", path], options)
  return pages.flat()
}
