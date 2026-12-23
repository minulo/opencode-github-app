import type { GitHubApp } from "../rpc"
import { services } from "./kit"

type Methods = GitHubApp["methods"]
type Name = keyof Methods
type Shape<Schema> = Schema extends { "~standard": { types?: infer Types } } ? NonNullable<Types> : never
type InputOf<Key extends Name> = Shape<Methods[Key]["input"]> extends { input: infer Input } ? Input : never
type OutputOf<Key extends Name> = Shape<Methods[Key]["output"]> extends { output: infer Output } ? Output : never

/** The server part's methods. `directory` runs one for another folder than the server's own. */
export type Client = { readonly [Key in Name]: (input: InputOf<Key>, options?: { directory?: string }) => Promise<OutputOf<Key>> }

/**
 * Every method, with how many seconds it may take. OpenCode gives up on a call after a time of its choosing, and
 * waits five minutes at most: cloning or checking out a large repository may need them.
 */
const TIMEOUTS: Record<Name, number> = {
  status: 60,
  settings: 60,
  updateSettings: 60,
  inbox: 120,
  search: 120,
  repository: 120,
  branch: 120,
  pull: 120,
  pullFiles: 120,
  issue: 120,
  conversation: 120,
  pullCommits: 120,
  review: 120,
  comment: 120,
  merge: 120,
  draftPull: 120,
  createPull: 300,
  start: 300,
  prompt: 120,
  send: 120,
  agentMerge: 120,
  stopAgentMerge: 60,
  agentMergeJobs: 60,
  resolveRepo: 120,
  cloneRepo: 300,
  repositories: 120,
  searchRepos: 120,
  repoItems: 120,
  sessions: 120,
  archiveSession: 60,
  sessionPulls: 120,
  newSession: 300,
  listRepo: 60,
  addFolder: 60,
  listRepos: 60,
  chatsFolder: 60,
  tools: 60,
  pullAction: 120,
  issueAction: 120,
  createIssue: 120,
  resolveThread: 120,
  reply: 120,
  notifications: 120,
  markRead: 120,
  activity: 120,
}

/**
 * How long to wait before each further attempt, in seconds. OpenCode unloads a folder's plugins once it has been idle
 * for a few minutes, and answers `rpc.unavailable` while it loads them again. The method has not run then, so asking
 * again is safe for every one.
 */
const DELAYS = [0.15, 0.3, 0.6, 1.2, 2.4, 2.4]

/** What a failed call throws: the server part's own error, with its type and data. */
export class RpcFailure extends Error {
  type?: string
  data?: unknown
  constructor(message: string, type?: string, data?: unknown) {
    super(message)
    this.type = type
    this.data = data
  }
}

type Failure = { type?: unknown; message?: unknown; data?: unknown }

function failure(name: string, response: ServerResponse): RpcFailure {
  const body = response.json as (Failure & { error?: Failure }) | undefined
  const known = body && typeof body === "object" ? (body.error && typeof body.error === "object" ? body.error : body) : undefined
  const message =
    typeof known?.message === "string" && known.message
      ? known.message
      : response.status === 0
        ? (response.error ?? "OpenCode's server didn't answer.")
        : `The GitHub plugin couldn't answer “${name}” (${response.status}).`
  return new RpcFailure(message, typeof known?.type === "string" ? known.type : undefined, known?.data)
}

async function call(name: Name, input: unknown, options?: { directory?: string }): Promise<unknown> {
  const { Server } = services()
  for (let attempt = 0; ; attempt++) {
    const response = await Server.RpcAsync("github-app", name, input, {
      timeout: TIMEOUTS[name],
      ...(options?.directory ? { directory: options.directory } : {}),
    })
    if (response.ok) return (response.json as { output?: unknown } | undefined)?.output
    const error = failure(name, response)
    if (error.type !== "rpc.unavailable" || attempt >= DELAYS.length) throw error
    await task.wait(DELAYS[attempt])
  }
}

export function client(): Client {
  const methods: Partial<Record<Name, unknown>> = {}
  for (const name of Object.keys(TIMEOUTS) as Name[])
    methods[name] = (input: unknown, options?: { directory?: string }) => call(name, input, options)
  return methods as Client
}
