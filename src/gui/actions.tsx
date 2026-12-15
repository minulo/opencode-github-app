import { createSignal, For, onMount, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { AgentMergeJob, ItemRef, MergeMethod, PromptIntent, PullDetail, RepoEntry, SessionMode, StartIntent } from "../shared/types"
import { itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS, checkLabel } from "../shared/format"
import type { definition } from "./definition"
import { SERVER, useState, type Ctx } from "./state"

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

function Field(props: { label: string; hint?: string; children: unknown }) {
  return (
    <div class="gha-field">
      <span class="gha-field-label">{props.label}</span>
      {props.children as never}
      <Show when={props.hint}>
        <span class="gha-field-hint">{props.hint}</span>
      </Show>
    </div>
  )
}

/** A switch as a row of its own: its name and what it does on the left, the host's switch on the right. */
function Toggle(props: { label: string; description?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const ctx = usePlugin<typeof definition>()
  return (
    <div class="gha-toggle">
      <span class="gha-toggle-text" onClick={() => props.onChange(!props.checked)}>
        <span class="gha-field-label">{props.label}</span>
        <Show when={props.description}>
          <span class="gha-field-hint">{props.description}</span>
        </Show>
      </span>
      <ctx.ui.Switch label={props.label} hideLabel checked={props.checked} onChange={props.onChange} />
    </div>
  )
}

function Status(props: { busy?: string; error?: string }) {
  const ctx = usePlugin<typeof definition>()
  return (
    <>
      <Show when={props.busy}>
        <div class="gha-status">
          <ctx.ui.Loader size="small" />
          <span>{props.busy}</span>
        </div>
      </Show>
      <Show when={props.error}>
        <div class="gha-status gha-status-error">{props.error}</div>
      </Show>
    </>
  )
}

function StartDialog(props: { item: StartItem; intent?: StartIntent; close: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [intent, setIntent] = createSignal<StartIntent>(props.intent ?? "work")
  const [mode, setMode] = createSignal<SessionMode>(
    props.intent === "review" ? "plan" : (state.settings()?.sessionAgent ?? "build"),
  )
  const [busy, setBusy] = createSignal<string>()
  const [error, setError] = createSignal<string>()

  const start = async () => {
    const item = props.item
    setError(undefined)
    try {
      setBusy("Finding a local checkout…")
      const found = await state.gh().resolveRepo({ repo: item.repo })
      let directory = found.directory
      if (!directory) {
        const clone = await ctx.dialogs.confirm({
          title: `Clone ${item.repo}?`,
          description: `It isn't cloned on this machine yet. Clone it into ${found.cloneTarget}?`,
          confirm: "Clone",
        })
        if (!clone) return
        setBusy(`Cloning ${item.repo}… This can take a few minutes.`)
        directory = (await state.gh().cloneRepo({ repo: item.repo })).directory
      }
      setBusy(item.kind === "pull" ? "Checking out the pull request in a new worktree…" : "Creating a worktree and branch…")
      const result = await state
        .gh()
        .start({ repo: item.repo, number: item.number, kind: item.kind, intent: intent(), agent: mode() }, { location: { directory: directory! } })
      props.close()
      if (result.sessionID) {
        // The session opens with the GitHub panel beside it, on the page of what it was started from.
        state.goIn(result.sessionID, { page: item.kind === "pull" ? "pull" : "issue", repo: item.repo, number: item.number })
        state.openSession(result.sessionID)
        // Nothing runs until you press Send: the session exists in its worktree, and its composer gets the prompt.
        // An app draft for the worktree's directory would run in the project's main checkout instead.
        state.fillComposer(result.sessionID, result.prompt)
      }
      ctx.toast.show({
        variant: "success",
        title: result.reused ? "Using the existing worktree" : "Session ready",
        description: `Branch ${result.branch}. The prompt is in the message box: change it if you like, then press Send.`,
      })
      void state.loadInbox()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <ui.Dialog
      title={props.item.kind === "pull" ? `Start a session from #${props.item.number}` : `Work on #${props.item.number}`}
      description={`${props.item.repo} · ${props.item.title}`}
      size="fit"
      footer={
        <div class="gha-dialog-footer">
          <ui.Button variant="ghost" onClick={props.close} disabled={!!busy()}>
            Cancel
          </ui.Button>
          <ui.Button variant="contrast" icon="new-session" busy={!!busy()} onClick={() => void start()}>
            Create session
          </ui.Button>
        </div>
      }
    >
      <div class="gha-form">
        <Show when={props.item.kind === "pull"}>
          <Field label="Goal">
            <ui.Select<StartIntent>
              label="Goal"
              value={intent()}
              onChange={(value) => {
                setIntent(value)
                if (value === "review") setMode("plan")
              }}
              options={[
                { value: "work", label: "Continue the work: address feedback and failing checks" },
                { value: "review", label: "Review it: the agent reports findings, no edits" },
              ]}
            />
          </Field>
        </Show>
        <Field label="Mode" hint="Sets the session's agent. You can switch it later.">
          <ui.Select<SessionMode> label="Mode" value={mode()} onChange={setMode} options={MODES} />
        </Field>
        <p class="gha-muted">
          The session gets its own git worktree, so it can't collide with your other work. Its prompt waits in the
          message box until you press Send.
        </p>
        <Status busy={busy()} error={error()} />
      </div>
    </ui.Dialog>
  )
}

export function startSession(ctx: Ctx, item: StartItem, intent?: StartIntent) {
  ctx.dialogs.open((dialog) => <StartDialog item={item} intent={intent} close={dialog.close} />)
}

function NewSessionDialog(props: { repo: string; close: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [mode, setMode] = createSignal<SessionMode>(state.settings()?.sessionAgent ?? "build")
  const [workspace, setWorkspace] = createSignal<"worktree" | "checkout">("worktree")
  const [prompt, setPrompt] = createSignal("")
  const [title, setTitle] = createSignal("")
  const [busy, setBusy] = createSignal<string>()
  const [error, setError] = createSignal<string>()

  const start = async () => {
    setError(undefined)
    try {
      setBusy("Finding a local checkout…")
      const found = await state.gh().resolveRepo({ repo: props.repo })
      if (!found.directory) {
        const clone = await ctx.dialogs.confirm({
          title: `Clone ${props.repo}?`,
          description: `It isn't cloned on this machine yet. Clone it into ${found.cloneTarget}?`,
          confirm: "Clone",
        })
        if (!clone) return
        setBusy(`Cloning ${props.repo}… This can take a few minutes.`)
        await state.gh().cloneRepo({ repo: props.repo })
      }
      setBusy(workspace() === "worktree" ? "Creating an isolated worktree…" : "Opening the checkout…")
      const result = await state.gh().newSession({
        repo: props.repo,
        workspace: workspace(),
        agent: mode(),
        prompt: prompt().trim() || undefined,
        title: title().trim() || undefined,
      })
      props.close()
      if (result.sessionID) {
        state.openSession(result.sessionID)
        // Nothing runs until you press Send: what you wrote waits in the session's message box.
        if (result.prompt.trim()) state.fillComposer(result.sessionID, result.prompt)
      }
      ctx.toast.show({
        variant: "success",
        title: "Session ready",
        description: `${props.repo} · ${result.branch}. ${result.prompt.trim() ? "Your prompt is in the message box: press Send when it's right." : "Write what the agent should do, then press Send."}`,
      })
      void state.loadSessions(true)
      void state.loadRepositories(true)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <ui.Dialog
      title="New session"
      description={props.repo}
      size="fit"
      footer={
        <div class="gha-dialog-footer">
          <ui.Button variant="ghost" onClick={props.close} disabled={!!busy()}>
            Cancel
          </ui.Button>
          <ui.Button variant="contrast" icon="new-session" busy={!!busy()} onClick={() => void start()}>
            Create session
          </ui.Button>
        </div>
      }
    >
      <div class="gha-form">
        <Field label="What should the agent do?" hint="It waits in the session's message box until you press Send. Leave it empty to write it there.">
          <textarea
            class="gha-textarea gha-textarea-tall"
            placeholder={`Work on something in ${props.repo}…`}
            value={prompt()}
            onInput={(event) => setPrompt(event.currentTarget.value)}
            disabled={!!busy()}
            autofocus
          />
        </Field>
        <Field label="Title" hint="Optional. The first prompt becomes the title otherwise.">
          <ui.TextInput label="Title" value={title()} onInput={setTitle} disabled={!!busy()} />
        </Field>
        <Field label="Workspace" hint="A worktree keeps this session off your current branch.">
          <ui.Select<"worktree" | "checkout">
            label="Workspace"
            value={workspace()}
            onChange={setWorkspace}
            options={[
              { value: "worktree", label: "New isolated worktree" },
              { value: "checkout", label: "Use the existing checkout" },
            ]}
          />
        </Field>
        <Field label="Mode" hint="Sets the session's agent. You can switch it later.">
          <ui.Select<SessionMode> label="Mode" value={mode()} onChange={setMode} options={MODES} />
        </Field>
        <Status busy={busy()} error={error()} />
      </div>
    </ui.Dialog>
  )
}

export function newSession(ctx: Ctx, repo: string) {
  ctx.dialogs.open((dialog) => <NewSessionDialog repo={repo} close={dialog.close} />)
}

/**
 * New chat: a conversation in no repository, run in the Chats folder. The app opens it as a draft, and nothing runs
 * until you send.
 */
export async function newChat(ctx: Ctx) {
  const state = useState()
  try {
    const { directory } = await state.gh().chatsFolder({})
    state.closeBrowser?.()
    ctx.layout.draft({ server: SERVER, directory, prompt: "" })
  } catch (error) {
    ctx.toast.show({ variant: "error", title: "Couldn't start a new chat", description: errorMessage(error) })
  }
}

/** New session without a repository yet: asks which one, then opens the New session dialog for it. */
export async function pickNewSession(ctx: Ctx) {
  const state = useState()
  if (!state.repositories()) await state.loadRepositories()
  const repos = state.repositories()?.repos ?? []
  const picked = await ctx.dialogs.select<RepoEntry>({
    title: "New session",
    placeholder: "Choose a repository",
    options: repos.map((repo) => ({
      title: repo.repo,
      description: repo.local ? repo.local.directory : "not cloned yet",
      value: repo,
    })),
  })
  if (picked) newSession(ctx, picked.repo)
}

function NewIssueDialog(props: { repo?: string; title?: string; body?: string; close: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const session = ctx.sessions.current()
  const [repo, setRepo] = createSignal(props.repo ?? (session ? state.branches[session.directory]?.repo : undefined) ?? "")
  const [title, setTitle] = createSignal(props.title ?? "")
  const [body, setBody] = createSignal(props.body ?? "")
  const [busy, setBusy] = createSignal<string>()
  const [error, setError] = createSignal<string>()

  const create = async () => {
    setError(undefined)
    try {
      setBusy("Creating the issue…")
      const created = await state.gh().createIssue({ repo: repo().trim(), title: title().trim(), body: body() })
      props.close()
      ctx.toast.show({ variant: "success", title: `Created ${created.repo}#${created.number}`, description: title().trim() })
      state.openIssue(created)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <ui.Dialog
      title="New issue"
      size="fit"
      footer={
        <div class="gha-dialog-footer">
          <ui.Button variant="ghost" onClick={props.close} disabled={!!busy()}>
            Cancel
          </ui.Button>
          <ui.Button
            variant="contrast"
            icon={ctx.icons.issue}
            busy={!!busy()}
            disabled={!repo().trim() || !title().trim()}
            onClick={() => void create()}
          >
            Create issue
          </ui.Button>
        </div>
      }
    >
      <div class="gha-form">
        <Field label="Repository" hint="As owner/name.">
          <ui.TextInput label="Repository" value={repo()} onInput={setRepo} disabled={!!busy()} />
        </Field>
        <Field label="Title">
          <ui.TextInput label="Title" value={title()} onInput={setTitle} disabled={!!busy()} />
        </Field>
        <Field label="Description" hint="Markdown.">
          <textarea
            class="gha-textarea gha-textarea-tall"
            value={body()}
            onInput={(event) => setBody(event.currentTarget.value)}
            disabled={!!busy()}
          />
        </Field>
        <Status busy={busy()} error={error()} />
      </div>
    </ui.Dialog>
  )
}

/** Opens the New issue form, filled in with a draft when there is one, for the user to check and create. */
export function newIssue(ctx: Ctx, repo?: string, draft: { title?: string; body?: string } = {}) {
  ctx.dialogs.open((dialog) => <NewIssueDialog repo={repo} title={draft.title} body={draft.body} close={dialog.close} />)
}

/**
 * Adds a repository to the list, or removes it after asking. Removing hides its sessions with it; nothing is deleted,
 * and Undo or adding it again brings everything back.
 */
export async function listRepo(ctx: Ctx, repo: string, listed: boolean) {
  const state = useState()
  if (!listed) {
    const count = state.sessions().filter((session) => session.repo === repo).length
    const ok = await ctx.dialogs.confirm({
      title: `Remove ${repo} from the list?`,
      description: count
        ? `Its ${count === 1 ? "session leaves" : `${count} sessions leave`} the list with it, and come${count === 1 ? "s" : ""} back when you add it again. Nothing is deleted: its files and sessions stay as they are.`
        : "Nothing is deleted: its files stay where they are, and you can add it again from Add repository.",
      confirm: "Remove",
    })
    if (!ok) return
  }
  try {
    state.setSettings(await state.gh().listRepo({ repo, listed }))
    void state.loadRepositories(true)
    ctx.toast.show({
      variant: "success",
      title: listed ? `Added ${repo} to the list` : `Removed ${repo} from the list`,
      actions: listed ? [] : [{ label: "Undo", run: () => void listRepo(ctx, repo, true) }],
    })
  } catch (error) {
    ctx.toast.show({ variant: "error", title: listed ? `Couldn't add ${repo}` : `Couldn't remove ${repo}`, description: errorMessage(error) })
  }
}

/** Adds several repositories to the list at once. Says whether it worked, so a dialog can stay open when it didn't. */
export async function addRepos(ctx: Ctx, repos: string[]) {
  const state = useState()
  try {
    state.setSettings(await state.gh().listRepos({ repos, listed: true }))
    void state.loadRepositories(true)
    ctx.toast.show({
      variant: "success",
      title: repos.length === 1 ? `Added ${repos[0]} to the list` : `Added ${repos.length} repositories to the list`,
      description: repos.length === 1 ? undefined : repos.join(", "),
    })
    return true
  } catch (error) {
    ctx.toast.show({ variant: "error", title: repos.length === 1 ? `Couldn't add ${repos[0]}` : "Couldn't add the repositories", description: errorMessage(error) })
    return false
  }
}

function CreatePullDialog(props: { directory: string; close: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [title, setTitle] = createSignal("")
  const [body, setBody] = createSignal("")
  const [base, setBase] = createSignal("")
  const [branch, setBranch] = createSignal("")
  const [draft, setDraft] = createSignal(false)
  const [busy, setBusy] = createSignal<string | undefined>("Writing a title and description from your commits…")
  const [error, setError] = createSignal<string>()

  onMount(() => {
    state
      .gh()
      .draftPull({ directory: props.directory })
      .then((value) => {
        setTitle(value.title)
        setBody(value.body)
        setBase(value.base)
        setBranch(value.branch)
      })
      .catch((cause) => setError(errorMessage(cause)))
      .finally(() => setBusy(undefined))
  })

  const create = async () => {
    setError(undefined)
    setBusy("Pushing the branch and opening the pull request…")
    try {
      const created = await state.gh().createPull({
        directory: props.directory,
        title: title(),
        body: body(),
        base: base() || undefined,
        draft: draft(),
      })
      props.close()
      void state.loadBranch(props.directory, true)
      state.openPull(created)
      ctx.toast.show({
        variant: "success",
        title: `Opened #${created.number}`,
        description: created.url,
        actions: [{ label: "Open on GitHub", run: () => ctx.system.openExternal(created.url) }],
      })
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <ui.Dialog
      title="Create pull request"
      description={branch() ? `${branch()} → ${base()}` : undefined}
      size="large"
      footer={
        <div class="gha-dialog-footer">
          <ui.Switch label="Draft" checked={draft()} onChange={setDraft} />
          <span class="gha-spacer" />
          <ui.Button variant="ghost" onClick={props.close}>
            Cancel
          </ui.Button>
          <ui.Button
            variant="contrast"
            icon="cloud-upload"
            busy={!!busy()}
            disabled={!title().trim() || !branch()}
            onClick={() => void create()}
          >
            {draft() ? "Create draft" : "Create pull request"}
          </ui.Button>
        </div>
      }
    >
      <div class="gha-form">
        <Field label="Title">
          <ui.TextInput label="Title" value={title()} onInput={setTitle} disabled={!!busy()} autofocus />
        </Field>
        <Field label="Description">
          <textarea
            class="gha-textarea gha-textarea-tall"
            value={body()}
            onInput={(event) => setBody(event.currentTarget.value)}
            disabled={!!busy()}
          />
        </Field>
        <Field label="Base branch" hint="The branch the pull request merges into.">
          <ui.TextInput label="Base branch" value={base()} onInput={setBase} disabled={!!busy()} />
        </Field>
        <Status busy={busy()} error={error()} />
      </div>
    </ui.Dialog>
  )
}

export function createPull(ctx: Ctx, directory: string) {
  ctx.dialogs.open((dialog) => <CreatePullDialog directory={directory} close={dialog.close} />)
}

function MergeDialog(props: { item: ItemRef; close: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [pull, setPull] = createSignal<PullDetail>()
  const [method, setMethod] = createSignal<MergeMethod>("squash")
  const [deleteBranch, setDeleteBranch] = createSignal(state.settings()?.deleteBranch ?? true)
  const [auto, setAuto] = createSignal(false)
  const [busy, setBusy] = createSignal<string | undefined>("Checking the pull request…")
  const [error, setError] = createSignal<string>()

  const methods = () => (["squash", "merge", "rebase"] as const).filter((value) => pull()?.mergeMethods[value])

  onMount(() => {
    state
      .gh()
      .pull(props.item)
      .then((value) => {
        setPull(value)
        const preferred = state.settings()?.mergeMethod ?? "squash"
        setMethod(value.mergeMethods[preferred] ? preferred : (methods()[0] ?? "merge"))
        setAuto(value.checksSummary.pending > 0 || value.mergeStateStatus === "BLOCKED")
      })
      .catch((cause) => setError(errorMessage(cause)))
      .finally(() => setBusy(undefined))
  })

  const merge = async () => {
    setError(undefined)
    setBusy(auto() ? "Turning on auto-merge…" : "Merging…")
    try {
      const result = await state.gh().merge({ ...props.item, method: method(), deleteBranch: deleteBranch(), auto: auto() })
      props.close()
      ctx.toast.show({ variant: "success", title: result.merged ? `Merged #${props.item.number}` : "Auto-merge on", description: result.message })
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <ui.Dialog
      title={`Merge #${props.item.number}`}
      description={pull()?.title}
      size="fit"
      footer={
        <div class="gha-dialog-footer">
          <ui.Button variant="ghost" onClick={props.close}>
            Cancel
          </ui.Button>
          <ui.Button variant="contrast" icon={ctx.icons.merged} busy={!!busy()} disabled={!pull()} onClick={() => void merge()}>
            {auto() ? "Enable auto-merge" : METHOD_LABELS[method()]}
          </ui.Button>
        </div>
      }
    >
      <div class="gha-form">
        <Show when={pull()}>
          {(value) => (
            <div class="gha-merge-summary">
              <span class={`gha-check gha-check-${value().checks}`}>{checkLabel(value().checks, value().checksSummary)}</span>
              <span>Review: {value().reviewDecision?.toLowerCase().replace("_", " ") ?? "not required"}</span>
              <span>Mergeable: {value().mergeStateStatus.toLowerCase()}</span>
              <Show when={!value().viewerCanMerge}>
                <span class="gha-check-failure">You may not have permission to merge this repository.</span>
              </Show>
            </div>
          )}
        </Show>
        <Field label="Method">
          <ui.Select<MergeMethod>
            label="Method"
            value={method()}
            onChange={setMethod}
            options={methods().map((value) => ({ value, label: METHOD_LABELS[value] }))}
          />
        </Field>
        <Toggle label="Delete the branch after merging" checked={deleteBranch()} onChange={setDeleteBranch} />
        <Toggle
          label="Merge when ready (auto-merge)"
          description="GitHub merges once required checks and reviews pass. The repository must allow auto-merge."
          checked={auto()}
          onChange={setAuto}
        />
        <Status busy={busy()} error={error()} />
      </div>
    </ui.Dialog>
  )
}

export function mergePull(ctx: Ctx, ref: ItemRef) {
  ctx.dialogs.open((dialog) => <MergeDialog item={ref} close={dialog.close} />)
}

function AgentMergeDialog(props: { item: ItemRef; target: { sessionID: string; directory: string }; close: () => void }) {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const existing = (): AgentMergeJob | undefined => state.jobs[itemKey(props.item)]
  const [fixChecks, setFixChecks] = createSignal(existing()?.fixChecks ?? true)
  const [addressFeedback, setAddressFeedback] = createSignal(existing()?.addressFeedback ?? true)
  const [merge, setMerge] = createSignal(existing()?.merge ?? true)
  const [method, setMethod] = createSignal<MergeMethod>(existing()?.method ?? state.settings()?.mergeMethod ?? "squash")
  const [attempts, setAttempts] = createSignal(String(existing()?.maxAttempts ?? state.settings()?.maxAttempts ?? 5))
  const [busy, setBusy] = createSignal<string>()
  const [error, setError] = createSignal<string>()

  const enable = async () => {
    setError(undefined)
    setBusy("Turning on Agent Merge…")
    try {
      const job = await state.gh().agentMerge({
        ...props.item,
        sessionID: props.target.sessionID,
        directory: props.target.directory,
        fixChecks: fixChecks(),
        addressFeedback: addressFeedback(),
        merge: merge(),
        method: method(),
        maxAttempts: Number(attempts()),
      })
      props.close()
      ctx.toast.show({ variant: "success", title: "Agent Merge is on", description: job.detail, icon: ctx.icons.agent })
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(undefined)
    }
  }

  const disable = async () => {
    setBusy("Turning off Agent Merge…")
    try {
      await state.gh().stopAgentMerge(props.item)
      props.close()
      ctx.toast.show({ title: "Agent Merge is off" })
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <ui.Dialog
      title={`Agent Merge for #${props.item.number}`}
      description="Carries the pull request to merge: the session's agent fixes failing checks and review feedback, then it merges once every requirement passes."
      size="fit"
      footer={
        <div class="gha-dialog-footer">
          <Show when={existing()}>
            <ui.Button variant="danger" onClick={() => void disable()} disabled={!!busy()}>
              Turn off
            </ui.Button>
          </Show>
          <span class="gha-spacer" />
          <ui.Button variant="ghost" onClick={props.close}>
            Cancel
          </ui.Button>
          <ui.Button variant="contrast" icon={ctx.icons.agent} busy={!!busy()} onClick={() => void enable()}>
            {existing() ? "Update" : "Turn on"}
          </ui.Button>
        </div>
      }
    >
      <div class="gha-form">
        <Show when={existing()}>
          {(job) => (
            <div class="gha-callout">
              <strong>{AGENT_MERGE_LABELS[job().status]}</strong>
              <span>{job().detail}</span>
              <span class="gha-muted">
                {job().attempts} of {job().maxAttempts} agent attempts used
              </span>
            </div>
          )}
        </Show>
        <Toggle label="Fix failing checks and merge conflicts" checked={fixChecks()} onChange={setFixChecks} />
        <Toggle label="Address review feedback" checked={addressFeedback()} onChange={setAddressFeedback} />
        <Toggle label="Merge when everything passes" checked={merge()} onChange={setMerge} />
        <Field label="Merge method">
          <ui.Select<MergeMethod>
            label="Merge method"
            value={method()}
            onChange={setMethod}
            disabled={!merge()}
            options={(Object.keys(METHOD_LABELS) as MergeMethod[]).map((value) => ({ value, label: METHOD_LABELS[value] }))}
          />
        </Field>
        <Field label="Agent attempts" hint="Agent Merge stops and asks for help after this many prompts.">
          <ui.Select
            label="Agent attempts"
            value={attempts()}
            onChange={setAttempts}
            options={["2", "3", "5", "8", "12"].map((value) => ({ value, label: value }))}
          />
        </Field>
        <Status busy={busy()} error={error()} />
      </div>
    </ui.Dialog>
  )
}

export function agentMerge(ctx: Ctx, ref: ItemRef, target: { sessionID: string; directory: string }) {
  ctx.dialogs.open((dialog) => <AgentMergeDialog item={ref} target={target} close={dialog.close} />)
}

/** The session working on a pull request: the routed session when its branch is the PR's, else the linked one. */
export function targetSession(ctx: Ctx, ref: ItemRef, link?: { sessionID?: string; directory: string }) {
  const state = useState()
  const session = ctx.sessions.current()
  const status = session ? state.branches[session.directory] : undefined
  if (session && status?.pull?.repo === ref.repo && status.pull.number === ref.number)
    return { sessionID: session.id, directory: session.directory }
  if (link?.sessionID) return { sessionID: link.sessionID, directory: link.directory }
  const job = state.jobs[itemKey(ref)]
  if (job) return { sessionID: job.sessionID, directory: job.directory }
  return undefined
}

/** Sends an agent prompt about a pull request into its session, or offers to start one. */
export async function sendPrompt(
  ctx: Ctx,
  ref: ItemRef & { title: string },
  intent: PromptIntent,
  link?: { sessionID?: string; directory: string },
  /** The one review thread a `fix-thread` prompt is about. */
  threadId?: string,
) {
  const state = useState()
  const target = targetSession(ctx, ref, link)
  if (!target) {
    startSession(ctx, { ...ref, kind: "pull" }, intent === "review" ? "review" : "work")
    return
  }
  const progress = ctx.toast.show({ variant: "loading", title: "Preparing the prompt…", persistent: true })
  try {
    const { prompt } = await state.gh().prompt({ repo: ref.repo, number: ref.number, intent, directory: target.directory, threadId })
    await state.gh().send({ sessionID: target.sessionID, text: prompt })
    progress.dismiss()
    ctx.toast.show({
      variant: "success",
      title: "Sent to the agent",
      actions: ctx.sessions.current()?.id === target.sessionID ? [] : [{ label: "Open session", run: () => state.openSession(target.sessionID) }],
    })
  } catch (cause) {
    progress.dismiss()
    ctx.toast.show({ variant: "error", title: "Couldn't send the prompt", description: errorMessage(cause) })
  }
}

export function agentMergeFor(ctx: Ctx, ref: ItemRef & { title: string }, link?: { sessionID?: string; directory: string }) {
  const target = targetSession(ctx, ref, link)
  if (!target) {
    ctx.toast.show({
      variant: "error",
      title: "Agent Merge needs a session",
      description: "Start a session from this pull request first: Agent Merge sends fixes through that session's agent.",
      actions: [{ label: "Start session", run: () => startSession(ctx, { ...ref, kind: "pull" }) }],
    })
    return
  }
  agentMerge(ctx, ref, target)
}
