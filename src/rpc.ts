import { Rpc } from "@opencode/plugin/rpc"
import type { StandardSchemaV1 } from "@standard-schema/spec"
import type {
  AgentMergeEvent,
  AgentMergeJob,
  AgentMergeOptions,
  BranchPull,
  BranchStatus,
  ChangedEvent,
  Conversation,
  DraftComment,
  GhStatus,
  GitHubNotification,
  Inbox,
  IssueAction,
  IssueDetail,
  Item,
  ItemRef,
  MergeMethod,
  NewSessionInput,
  OpenEvent,
  PreparedEvent,
  PromptIntent,
  PullAction,
  PullCommit,
  PullDetail,
  PullFiles,
  RepoEntry,
  RepoOverview,
  Repositories,
  ReviewEvent,
  SessionEntry,
  SessionLink,
  Settings,
  StartInput,
  StartResult,
  ToolSummary,
} from "./shared/types"

export type * from "./shared/types"

/** A typed schema that accepts any value. The server part produces every value, so it only carries the type. */
function shape<T>(): StandardSchemaV1<T, T> {
  return {
    "~standard": {
      version: 1,
      vendor: "opencode-github-app",
      validate: (value) => ({ value: value as T }),
    },
  }
}

function method<Input, Output>() {
  return {
    input: shape<Input>(),
    output: shape<Output>(),
    errors: { failed: shape<{ code: string }>() },
  }
}

type Empty = Record<string, never>

export const GitHubApp = Rpc.define({
  id: "github-app",
  methods: {
    status: method<Empty, GhStatus>(),
    settings: method<Empty, Settings>(),
    updateSettings: method<Partial<Settings>, Settings>(),
    inbox: method<{ refresh?: boolean }, Inbox>(),
    search: method<{ query: string; repo?: string }, { items: Item[] }>(),
    repository: method<{ directory: string; refresh?: boolean }, RepoOverview>(),
    branch: method<{ directory: string; refresh?: boolean }, BranchStatus>(),
    pull: method<ItemRef, PullDetail>(),
    pullFiles: method<ItemRef, PullFiles>(),
    issue: method<ItemRef, IssueDetail>(),
    conversation: method<ItemRef & { kind: "pull" | "issue" }, Conversation>(),
    pullCommits: method<ItemRef, { commits: PullCommit[] }>(),
    review: method<ItemRef & { event: ReviewEvent; body: string; comments: DraftComment[] }, { url: string }>(),
    comment: method<ItemRef & { body: string }, { url: string }>(),
    merge: method<ItemRef & { method: MergeMethod; deleteBranch?: boolean; auto?: boolean }, { merged: boolean; message: string }>(),
    draftPull: method<{ directory: string }, { title: string; body: string; base: string; branch: string; repo: string }>(),
    createPull: method<
      { directory: string; title: string; body: string; base?: string; draft?: boolean },
      { number: number; url: string; repo: string }
    >(),
    start: method<StartInput, StartResult>(),
    prompt: method<ItemRef & { intent: PromptIntent; directory?: string; threadId?: string }, { prompt: string }>(),
    send: method<{ sessionID: string; text: string }, Empty>(),
    agentMerge: method<ItemRef & Partial<AgentMergeOptions> & { sessionID: string; directory: string }, AgentMergeJob>(),
    stopAgentMerge: method<ItemRef, Empty>(),
    agentMergeJobs: method<Empty, { jobs: AgentMergeJob[] }>(),
    resolveRepo: method<{ repo: string }, { directory: string | null; cloneTarget: string }>(),
    cloneRepo: method<{ repo: string }, { directory: string }>(),
    repositories: method<{ refresh?: boolean }, Repositories>(),
    searchRepos: method<{ query: string }, { repos: RepoEntry[] }>(),
    repoItems: method<{ repo: string }, { defaultBranch: string; pulls: Item[]; issues: Item[]; links: Record<string, SessionLink> }>(),
    sessions: method<{ archived?: boolean }, { sessions: SessionEntry[] }>(),
    archiveSession: method<{ sessionID: string; archived: boolean }, Empty>(),
    sessionPulls: method<{ heads: { repo: string; branch: string }[]; refresh?: boolean }, { pulls: Record<string, BranchPull> }>(),
    newSession: method<NewSessionInput, StartResult>(),
    listRepo: method<{ repo: string; listed: boolean }, Settings>(),
    addFolder: method<{ directory: string }, { repo: string; directory: string }>(),
    /** Adds several repositories to the list at once, or removes them. */
    listRepos: method<{ repos: string[]; listed: boolean }, Settings>(),
    /** The folder new chats run in, made if it is missing. */
    chatsFolder: method<Empty, { directory: string }>(),
    /** The tools agents have for the panel, and whether each asks first. */
    tools: method<Empty, { tools: ToolSummary[] }>(),
    pullAction: method<ItemRef & { action: PullAction; reviewers?: string[] }, { message: string }>(),
    issueAction: method<ItemRef & { action: IssueAction }, { message: string }>(),
    createIssue: method<{ repo: string; title: string; body: string; labels?: string[] }, { repo: string; number: number; url: string }>(),
    resolveThread: method<{ threadId: string; resolve: boolean }, Empty>(),
    reply: method<ItemRef & { commentId: number; body: string }, { url: string }>(),
    notifications: method<{ all?: boolean }, { items: GitHubNotification[] }>(),
    markRead: method<{ id?: string }, Empty>(),
    activity: method<{ hours?: number }, { markdown: string }>(),
  },
  events: {
    changed: { schema: shape<ChangedEvent>() },
    agentMerge: { schema: shape<AgentMergeEvent>() },
    /** An agent's tool asks the panel of its session to show a page. */
    open: { schema: shape<OpenEvent>() },
    /** An agent's tool prepared a session, whose message box waits for its prompt. */
    prepared: { schema: shape<PreparedEvent>() },
  },
})

export type GitHubApp = typeof GitHubApp

/** The message of an error thrown by an RPC call or by any other code. */
export function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message
  return String(error)
}

/** The code of a `failed` RPC error, such as `repo_not_found`. */
export function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("data" in error)) return undefined
  const data = (error as { data?: { code?: unknown } }).data
  return typeof data?.code === "string" ? data.code : undefined
}
