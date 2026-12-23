import ui from "@opencode/ui"
import { errorMessage } from "../shared/errors"
import type { ItemRef, MergeMethod, PromptIntent, PullDetail, SessionMode, StartIntent } from "../shared/types"
import { itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS, checkLabel } from "../shared/format"
import { choice, frame, labelled, openDialog, select, status, toggle, useProgress, type DialogView } from "./dialogs"
import { mounted, services, typed } from "./kit"
import { area, button, fact, field, icons, muted, spacer, text } from "./parts"
import { useState } from "./state"

const MODES: { value: SessionMode; label: string }[] = [
  { value: "build", label: "Interactive: works with you" },
  { value: "plan", label: "Plan: proposes a plan first, no edits" },
  { value: "autopilot", label: "Autopilot: works on its own until done" },
]

const METHOD_LABELS: Record<MergeMethod, string> = {
  squash: "Squash and merge",
  merge: "Create a merge commit",
  rebase: "Rebase and merge",
}

export type StartItem = ItemRef & { kind: "issue" | "pull"; title: string }

/** Where a pull request's agent works: a session and its folder. */
export type Target = { sessionID: string; directory: string }

const cancel = (view: DialogView, disabled = false) => button("Cancel", { key: `${view.key}cancel`, variant: "ghost", disabled, onPress: view.close })

/** The repository's checkout on this computer, cloned first if you say so. Nothing when you don't. */
async function checkout(repo: string, setBusy: (busy: string) => void) {
  const state = useState()
  setBusy("Finding a local checkout…")
  const found = await state.gh().resolveRepo({ repo })
  if (found.directory) return found.directory
  const clone = await services().Dialog.ConfirmAsync({
    title: `Clone ${repo}?`,
    body: `It isn't cloned on this machine yet. Clone it into ${found.cloneTarget}?`,
    confirmLabel: "Clone",
  })
  if (!clone) return undefined
  setBusy(`Cloning ${repo}… This can take a few minutes.`)
  return (await state.gh().cloneRepo({ repo })).directory
}

function startDialog(view: DialogView, item: StartItem, wanted?: StartIntent) {
  const state = useState()
  const [intent, setIntent] = choice<StartIntent>(view, "intent", wanted ?? "work")
  const [mode, setMode] = choice<SessionMode>(view, "mode", () => (wanted === "review" ? "plan" : (state.settings()?.sessionAgent ?? "build")))
  const progress = useProgress(view)

  const start = async () => {
    progress.setError(undefined)
    try {
      const directory = await checkout(item.repo, progress.setBusy)
      if (!directory) return
      progress.setBusy(item.kind === "pull" ? "Checking out the pull request in a new worktree…" : "Creating a worktree and branch…")
      const result = await state.gh().start({ repo: item.repo, number: item.number, kind: item.kind, intent: intent(), agent: mode() }, { directory })
      view.close()
      if (result.sessionID) {
        // The session opens with the GitHub panel beside it, on the page of what it was started from.
        state.goIn(result.sessionID, { page: item.kind === "pull" ? "pull" : "issue", repo: item.repo, number: item.number })
        state.openSession(result.sessionID)
        // Nothing runs until you press Send: the session exists in its worktree, and its composer gets the prompt.
        // An app draft for the worktree's directory would run in the project's main checkout instead.
        state.fillComposer(result.sessionID, result.prompt)
      }
      services().Toast.Show({
        variant: "success",
        title: result.reused ? "Using the existing worktree" : "Session ready",
        description: `Branch ${result.branch}. The prompt is in the message box: change it if you like, then press Send.`,
      })
      void state.loadSessions(true)
      void state.loadInbox()
    } catch (cause) {
      progress.setError(errorMessage(cause))
    } finally {
      progress.setBusy(undefined)
    }
  }

  return frame({
    title: item.kind === "pull" ? `Start a session from #${item.number}` : `Work on #${item.number}`,
    description: `${item.repo} · ${item.title}`,
    children: [
      item.kind === "pull" &&
        labelled(
          "Goal",
          select<StartIntent>(
            `${view.key}goal`,
            "Goal",
            intent(),
            [
              { value: "work", label: "Continue the work: address feedback and failing checks" },
              { value: "review", label: "Review it: the agent reports findings, no edits" },
            ],
            (value) => {
              setIntent(value)
              if (value === "review") setMode("plan")
            },
          ),
        ),
      labelled("Mode", select(`${view.key}mode`, "Mode", mode(), MODES, setMode), "Sets the session's agent. You can switch it later."),
      muted("The session gets its own git worktree, so it can't collide with your other work. Its prompt waits in the message box until you press Send.", {
        wrap: true,
      }),
      ...status(progress),
    ],
    footer: [
      cancel(view, !!progress.busy()),
      button("Create session", { key: `${view.key}start`, variant: "contrast", icon: "new-session", busy: !!progress.busy(), onPress: () => void start() }),
    ],
  })
}

export function startSession(item: StartItem, intent?: StartIntent) {
  openDialog("form", (view) => startDialog(view, item, intent))
}

function newSessionDialog(view: DialogView, repo: string) {
  const state = useState()
  const [mode, setMode] = choice<SessionMode>(view, "mode", () => state.settings()?.sessionAgent ?? "build")
  const [workspace, setWorkspace] = choice<"worktree" | "checkout">(view, "workspace", "worktree")
  const progress = useProgress(view)
  const busy = !!progress.busy()

  const start = async () => {
    const prompt = typed(`${view.key}prompt`).trim()
    const title = typed(`${view.key}title`).trim()
    progress.setError(undefined)
    try {
      if (!(await checkout(repo, progress.setBusy))) return
      progress.setBusy(workspace() === "worktree" ? "Creating an isolated worktree…" : "Opening the checkout…")
      const result = await state.gh().newSession({ repo, workspace: workspace(), agent: mode(), prompt: prompt || undefined, title: title || undefined })
      view.close()
      if (result.sessionID) {
        state.openSession(result.sessionID)
        // Nothing runs until you press Send: what you wrote waits in the session's message box.
        if (result.prompt.trim()) state.fillComposer(result.sessionID, result.prompt)
      }
      services().Toast.Show({
        variant: "success",
        title: "Session ready",
        description: `${repo} · ${result.branch}. ${result.prompt.trim() ? "Your prompt is in the message box: press Send when it's right." : "Write what the agent should do, then press Send."}`,
      })
      void state.loadSessions(true)
      void state.loadRepositories(true)
    } catch (cause) {
      progress.setError(errorMessage(cause))
    } finally {
      progress.setBusy(undefined)
    }
  }

  return frame({
    title: "New session",
    description: repo,
    children: [
      labelled(
        "What should the agent do?",
        area(`${view.key}prompt`, { label: "What should the agent do?", placeholder: `Work on something in ${repo}…`, h: 110, disabled: busy, onSubmit: () => void start() }),
        "It waits in the session's message box until you press Send. Leave it empty to write it there.",
      ),
      labelled("Title", field(`${view.key}title`, { label: "Title", disabled: busy }), "Optional. The first prompt becomes the title otherwise."),
      labelled(
        "Workspace",
        select(
          `${view.key}workspace`,
          "Workspace",
          workspace(),
          [
            { value: "worktree", label: "New isolated worktree" },
            { value: "checkout", label: "Use the existing checkout" },
          ],
          setWorkspace,
        ),
        "A worktree keeps this session off your current branch.",
      ),
      labelled("Mode", select(`${view.key}mode`, "Mode", mode(), MODES, setMode), "Sets the session's agent. You can switch it later."),
      ...status(progress),
    ],
    footer: [cancel(view, busy), button("Create session", { key: `${view.key}start`, variant: "contrast", icon: "new-session", busy, onPress: () => void start() })],
  })
}

export function newSession(repo: string) {
  openDialog("form", (view) => newSessionDialog(view, repo))
}

/**
 * New chat: a conversation in no repository, run in the Chats folder. The app opens it as a draft, and nothing runs
 * until you send.
 */
export async function newChat() {
  const { Dialog, Layout, Toast } = services()
  try {
    const { directory } = await useState().gh().chatsFolder({})
    if (Dialog.IsOpen("browser")) Dialog.Close()
    Layout.NewDraft(directory)
  } catch (error) {
    Toast.Show({ variant: "error", title: "Couldn't start a new chat", description: errorMessage(error) })
  }
}

/** New session without a repository yet: asks which one, then opens the New session dialog for it. */
export async function pickNewSession() {
  const state = useState()
  const { Dialog, Toast } = services()
  if (!state.repositories()) await state.loadRepositories()
  const repos = state.repositories()?.repos
  if (!repos) return void Toast.Show({ variant: "error", title: "Couldn't load your repositories", description: state.repositoriesError() })
  const picked = await Dialog.SelectAsync({
    title: "New session",
    placeholder: "Choose a repository",
    options: repos.map((repo) => ({ value: repo.repo, label: repo.repo, description: repo.local ? repo.local.directory : "not cloned yet" })),
  })
  if (picked) newSession(picked)
}

function newIssueDialog(view: DialogView, wanted: string | undefined, draft: { title?: string; body?: string }) {
  const state = useState()
  const session = services().Sessions.Routed()
  const progress = useProgress(view)
  const busy = !!progress.busy()
  const at = (name: string) => `${view.key}${name}`

  const create = async () => {
    const repo = typed(at("repo")).trim()
    const title = typed(at("title")).trim()
    if (!repo || !title || progress.busy()) return
    progress.setError(undefined)
    progress.setBusy("Creating the issue…")
    try {
      const created = await state.gh().createIssue({ repo, title, body: typed(at("body")) })
      view.close()
      services().Toast.Show({ variant: "success", title: `Created ${created.repo}#${created.number}`, description: title })
      state.openIssue(created)
    } catch (cause) {
      progress.setError(errorMessage(cause))
    } finally {
      progress.setBusy(undefined)
    }
  }

  const children = [
    labelled(
      "Repository",
      field(at("repo"), {
        label: "Repository",
        initial: () => wanted ?? (session ? state.branches.get(session.directory)?.repo : undefined) ?? "",
        disabled: busy,
      }),
      "As owner/name.",
    ),
    labelled("Title", field(at("title"), { label: "Title", initial: draft.title ?? "", disabled: busy })),
    labelled("Description", area(at("body"), { label: "Description", initial: draft.body ?? "", h: 140, disabled: busy, onSubmit: () => void create() }), "Markdown."),
    ...status(progress),
  ]
  return frame({
    title: "New issue",
    children,
    footer: [
      cancel(view, busy),
      button("Create issue", {
        key: at("create"),
        variant: "contrast",
        icon: icons.issue,
        busy,
        disabled: !typed(at("repo")).trim() || !typed(at("title")).trim(),
        onPress: () => void create(),
      }),
    ],
  })
}

/** Opens the New issue form, filled in with a draft when there is one, for the user to check and create. */
export function newIssue(repo?: string, draft: { title?: string; body?: string } = {}) {
  openDialog("form", (view) => newIssueDialog(view, repo, draft))
}

/**
 * Adds a repository to the list, or removes it after asking. Removing hides its sessions with it; nothing is deleted,
 * and Undo or adding it again brings everything back.
 */
export async function listRepo(repo: string, listed: boolean) {
  const state = useState()
  const { Dialog, Toast } = services()
  if (!listed) {
    const count = state.sessions().filter((session) => session.repo === repo).length
    const ok = await Dialog.ConfirmAsync({
      title: `Remove ${repo} from the list?`,
      body: count
        ? `Its ${count === 1 ? "session leaves" : `${count} sessions leave`} the list with it, and come${count === 1 ? "s" : ""} back when you add it again. Nothing is deleted: its files and sessions stay as they are.`
        : "Nothing is deleted: its files stay where they are, and you can add it again from Add repository.",
      confirmLabel: "Remove",
    })
    if (!ok) return
  }
  try {
    state.setSettings(await state.gh().listRepo({ repo, listed }))
    void state.loadRepositories(true)
    Toast.Show({
      variant: "success",
      title: listed ? `Added ${repo} to the list` : `Removed ${repo} from the list`,
      ...(listed ? {} : { actions: [{ label: "Undo", run: () => void listRepo(repo, true) }] }),
    })
  } catch (error) {
    Toast.Show({ variant: "error", title: listed ? `Couldn't add ${repo}` : `Couldn't remove ${repo}`, description: errorMessage(error) })
  }
}

/** Adds several repositories to the list at once. Says whether it worked, so a dialog can stay open when it didn't. */
export async function addRepos(repos: string[]) {
  const state = useState()
  const { Toast } = services()
  try {
    state.setSettings(await state.gh().listRepos({ repos, listed: true }))
    void state.loadRepositories(true)
    Toast.Show({
      variant: "success",
      title: repos.length === 1 ? `Added ${repos[0]} to the list` : `Added ${repos.length} repositories to the list`,
      ...(repos.length === 1 ? {} : { description: repos.join(", ") }),
    })
    return true
  } catch (error) {
    Toast.Show({ variant: "error", title: repos.length === 1 ? `Couldn't add ${repos[0]}` : "Couldn't add the repositories", description: errorMessage(error) })
    return false
  }
}

function createPullDialog(view: DialogView, directory: string) {
  const state = useState()
  const at = (name: string) => `${view.key}${name}`
  const progress = useProgress(view, "Writing a title and description from your commits…")
  const [written, setWritten] = choice<{ title: string; body: string; base: string; branch: string } | undefined>(view, "written", undefined)
  const [draft, setDraft] = choice(view, "draft", false)
  const busy = !!progress.busy()

  mounted("write", () => {
    state
      .gh()
      .draftPull({ directory })
      .then(setWritten)
      .catch((cause) => progress.setError(errorMessage(cause)))
      .finally(() => progress.setBusy(undefined))
  })

  const create = async () => {
    const title = typed(at("title"))
    if (!title.trim() || !written() || progress.busy()) return
    progress.setError(undefined)
    progress.setBusy("Pushing the branch and opening the pull request…")
    try {
      const created = await state.gh().createPull({ directory, title, body: typed(at("body")), base: typed(at("base")) || undefined, draft: draft() })
      view.close()
      void state.loadBranch(directory, true)
      state.openPull(created)
      services().Toast.Show({
        variant: "success",
        title: `Opened #${created.number}`,
        description: created.url,
        actions: [{ label: "Open on GitHub", run: () => services().System.OpenExternal(created.url) }],
      })
    } catch (cause) {
      progress.setError(errorMessage(cause))
    } finally {
      progress.setBusy(undefined)
    }
  }

  const value = written()
  return frame({
    title: "Create pull request",
    ...(value ? { description: `${value.branch} → ${value.base}` } : {}),
    children: [
      // The fields come once there is something to put in them, so nothing typed meanwhile is written over.
      value && labelled("Title", field(at("title"), { label: "Title", initial: value.title, disabled: busy })),
      value && labelled("Description", area(at("body"), { label: "Description", initial: value.body, h: 180, disabled: busy, onSubmit: () => void create() })),
      value && labelled("Base branch", field(at("base"), { label: "Base branch", initial: value.base, disabled: busy }), "The branch the pull request merges into."),
      ...status(progress),
    ],
    footer: [
      ui.switch({ key: at("draft"), label: "Draft", checked: draft(), onChange: (event) => setDraft(event.checked ?? !draft()) }),
      text("Draft", { size: 12 }),
      spacer(),
      cancel(view),
      button(draft() ? "Create draft" : "Create pull request", {
        key: at("create"),
        variant: "contrast",
        icon: "cloud-upload",
        busy,
        disabled: !value || !typed(at("title")).trim(),
        onPress: () => void create(),
      }),
    ],
  })
}

export function createPull(directory: string) {
  openDialog("form", (view) => createPullDialog(view, directory))
}

function mergeDialog(view: DialogView, item: ItemRef) {
  const state = useState()
  const [pull, setPull] = choice<PullDetail | undefined>(view, "pull", undefined)
  const [method, setMethod] = choice<MergeMethod>(view, "method", "squash")
  const [deleteBranch, setDeleteBranch] = choice(view, "delete", () => state.settings()?.deleteBranch ?? true)
  const [auto, setAuto] = choice(view, "auto", false)
  const progress = useProgress(view, "Checking the pull request…")
  const offered = (value: PullDetail | undefined) => (["squash", "merge", "rebase"] as const).filter((entry) => value?.mergeMethods[entry])

  mounted("check", () => {
    state
      .gh()
      .pull({ repo: item.repo, number: item.number })
      .then((value) => {
        const preferred = state.settings()?.mergeMethod ?? "squash"
        setMethod(value.mergeMethods[preferred] ? preferred : (offered(value)[0] ?? "merge"))
        setAuto(value.checksSummary.pending > 0 || value.mergeStateStatus === "BLOCKED")
        setPull(value)
      })
      .catch((cause) => progress.setError(errorMessage(cause)))
      .finally(() => progress.setBusy(undefined))
  })

  const merge = async () => {
    progress.setError(undefined)
    progress.setBusy(auto() ? "Turning on auto-merge…" : "Merging…")
    try {
      const result = await state.gh().merge({ repo: item.repo, number: item.number, method: method(), deleteBranch: deleteBranch(), auto: auto() })
      view.close()
      services().Toast.Show({ variant: "success", title: result.merged ? `Merged #${item.number}` : "Auto-merge on", description: result.message })
    } catch (cause) {
      progress.setError(errorMessage(cause))
    } finally {
      progress.setBusy(undefined)
    }
  }

  const value = pull()
  return frame({
    title: `Merge #${item.number}`,
    ...(value ? { description: value.title } : {}),
    children: [
      value &&
        ui.col({ gap: 2 }, [
          fact(checkLabel(value.checks, value.checksSummary), value.checks === "success" ? "success" : value.checks === "failure" ? "danger" : value.checks === "pending" ? "warning" : "muted"),
          muted(`Review: ${value.reviewDecision?.toLowerCase().replace("_", " ") ?? "not required"}`),
          muted(`Mergeable: ${value.mergeStateStatus.toLowerCase()}`),
          !value.viewerCanMerge && muted("You may not have permission to merge this repository.", { color: "status-danger", wrap: true }),
        ]),
      value &&
        labelled(
          "Method",
          select(
            `${view.key}method`,
            "Method",
            method(),
            offered(value).map((entry) => ({ value: entry, label: METHOD_LABELS[entry] })),
            setMethod,
          ),
        ),
      value && toggle(`${view.key}delete`, "Delete the branch after merging", deleteBranch(), setDeleteBranch),
      value &&
        toggle(
          `${view.key}auto`,
          "Merge when ready (auto-merge)",
          auto(),
          setAuto,
          "GitHub merges once required checks and reviews pass. The repository must allow auto-merge.",
        ),
      ...status(progress),
    ],
    footer: [
      cancel(view),
      button(auto() ? "Enable auto-merge" : METHOD_LABELS[method()], {
        key: `${view.key}merge`,
        variant: "contrast",
        icon: icons.merged,
        busy: !!progress.busy(),
        disabled: !value,
        onPress: () => void merge(),
      }),
    ],
  })
}

export function mergePull(ref: ItemRef) {
  openDialog("form", (view) => mergeDialog(view, ref))
}

function agentMergeDialog(view: DialogView, item: ItemRef, target: Target) {
  const state = useState()
  const { Toast } = services()
  const job = state.jobs.get(itemKey(item))
  const [fixChecks, setFixChecks] = choice(view, "checks", () => job?.fixChecks ?? true)
  const [addressFeedback, setAddressFeedback] = choice(view, "feedback", () => job?.addressFeedback ?? true)
  const [merge, setMerge] = choice(view, "merge", () => job?.merge ?? true)
  const [method, setMethod] = choice<MergeMethod>(view, "method", () => job?.method ?? state.settings()?.mergeMethod ?? "squash")
  const [attempts, setAttempts] = choice(view, "attempts", () => String(job?.maxAttempts ?? state.settings()?.maxAttempts ?? 5))
  const progress = useProgress(view)
  const busy = !!progress.busy()

  const run = async (doing: string, action: () => Promise<void>) => {
    progress.setError(undefined)
    progress.setBusy(doing)
    try {
      await action()
    } catch (cause) {
      progress.setError(errorMessage(cause))
    } finally {
      progress.setBusy(undefined)
    }
  }
  const enable = () =>
    run("Turning on Agent Merge…", async () => {
      const on = await state.gh().agentMerge({
        repo: item.repo,
        number: item.number,
        ...target,
        fixChecks: fixChecks(),
        addressFeedback: addressFeedback(),
        merge: merge(),
        method: method(),
        maxAttempts: Number(attempts()),
      })
      view.close()
      Toast.Show({ variant: "success", title: "Agent Merge is on", description: on.detail, icon: icons.agent })
    })
  const disable = () =>
    run("Turning off Agent Merge…", async () => {
      await state.gh().stopAgentMerge({ repo: item.repo, number: item.number })
      view.close()
      Toast.Show({ title: "Agent Merge is off" })
    })

  return frame({
    title: `Agent Merge for #${item.number}`,
    description: "Carries the pull request to merge: the session's agent fixes failing checks and review feedback, then it merges once every requirement passes.",
    children: [
      job &&
        ui.col({ gap: 2 }, [
          text(AGENT_MERGE_LABELS[job.status], { weight: "medium" }),
          muted(job.detail, { wrap: true }),
          muted(`${job.attempts} of ${job.maxAttempts} agent attempts used`),
        ]),
      toggle(`${view.key}checks`, "Fix failing checks and merge conflicts", fixChecks(), setFixChecks),
      toggle(`${view.key}feedback`, "Address review feedback", addressFeedback(), setAddressFeedback),
      toggle(`${view.key}merge`, "Merge when everything passes", merge(), setMerge),
      labelled(
        "Merge method",
        select(
          `${view.key}method`,
          "Merge method",
          method(),
          (["squash", "merge", "rebase"] as const).map((value) => ({ value, label: METHOD_LABELS[value] })),
          setMethod,
          !merge(),
        ),
      ),
      labelled(
        "Agent attempts",
        select(
          `${view.key}attempts`,
          "Agent attempts",
          attempts(),
          ["2", "3", "5", "8", "12"].map((value) => ({ value, label: value })),
          setAttempts,
        ),
        "Agent Merge stops and asks for help after this many prompts.",
      ),
      ...status(progress),
    ],
    footer: [
      job && button("Turn off", { key: `${view.key}off`, variant: "danger", disabled: busy, onPress: () => void disable() }),
      spacer(),
      cancel(view),
      button(job ? "Update" : "Turn on", { key: `${view.key}on`, variant: "contrast", icon: icons.agent, busy, onPress: () => void enable() }),
    ],
  })
}

/** The session working on a pull request: the one on screen when its branch is the pull request's, else the linked one. */
export function targetSession(ref: ItemRef, link?: { sessionID?: string; directory: string }): Target | undefined {
  const state = useState()
  const session = services().Sessions.Routed()
  const pull = session ? state.branches.get(session.directory)?.pull : undefined
  if (session && pull?.repo === ref.repo && pull.number === ref.number) return { sessionID: session.id, directory: session.directory }
  if (link?.sessionID) return { sessionID: link.sessionID, directory: link.directory }
  const job = state.jobs.get(itemKey(ref))
  if (job) return { sessionID: job.sessionID, directory: job.directory }
  return undefined
}

/** Sends an agent prompt about a pull request into its session, or offers to start one. */
export async function sendPrompt(
  ref: ItemRef & { title: string },
  intent: PromptIntent,
  link?: { sessionID?: string; directory: string },
  /** The one review thread a `fix-thread` prompt is about. */
  threadId?: string,
) {
  const state = useState()
  const { Sessions, Toast } = services()
  const target = targetSession(ref, link)
  if (!target) return startSession({ repo: ref.repo, number: ref.number, title: ref.title, kind: "pull" }, intent === "review" ? "review" : "work")
  const progress = Toast.Show({ variant: "loading", title: "Preparing the prompt…", persistent: true })
  try {
    const { prompt } = await state.gh().prompt({ repo: ref.repo, number: ref.number, intent, directory: target.directory, threadId })
    await state.gh().send({ sessionID: target.sessionID, text: prompt })
    progress.Dismiss()
    Toast.Show({
      variant: "success",
      title: "Sent to the agent",
      ...(Sessions.Routed()?.id === target.sessionID ? {} : { actions: [{ label: "Open session", run: () => state.openSession(target.sessionID) }] }),
    })
  } catch (cause) {
    progress.Dismiss()
    Toast.Show({ variant: "error", title: "Couldn't send the prompt", description: errorMessage(cause) })
  }
}

export function agentMergeFor(ref: ItemRef & { title: string }, link?: { sessionID?: string; directory: string }) {
  const target = targetSession(ref, link)
  if (target) return openDialog("form", (view) => agentMergeDialog(view, { repo: ref.repo, number: ref.number }, target))
  services().Toast.Show({
    variant: "error",
    title: "Agent Merge needs a session",
    description: "Start a session from this pull request first: Agent Merge sends fixes through that session's agent.",
    actions: [{ label: "Start session", run: () => startSession({ repo: ref.repo, number: ref.number, title: ref.title, kind: "pull" }) }],
  })
}
