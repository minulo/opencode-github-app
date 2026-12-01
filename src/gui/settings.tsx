import { createSignal, For, onMount, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { errorMessage } from "../rpc"
import type { GhStatus, MergeMethod, SessionMode, Settings, ToolSummary } from "../shared/types"
import type { definition } from "./definition"
import { useState } from "./state"

const TOOL_KINDS: Record<ToolSummary["kind"], string> = {
  read: "Reads only",
  panel: "Moves the panel",
  change: "Asks first",
}

export function SettingsView() {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const [status, setStatus] = createSignal<GhStatus>()
  const [checking, setChecking] = createSignal(false)
  const [roots, setRoots] = createSignal("")
  const [cloneRoot, setCloneRoot] = createSignal("")
  const [prefix, setPrefix] = createSignal("")
  const [chats, setChats] = createSignal("")
  const [tools, setTools] = createSignal<ToolSummary[]>()

  const check = async () => {
    setChecking(true)
    try {
      setStatus(await state.gh().status({}))
    } catch (error) {
      setStatus({ ok: false, error: errorMessage(error) })
    } finally {
      setChecking(false)
    }
  }

  const sync = (value: Settings | undefined) => {
    if (!value) return
    setRoots(value.searchRoots.join(", "))
    setCloneRoot(value.cloneRoot)
    setPrefix(value.branchPrefix)
    // A server part from before New chat has no Chats folder yet.
    setChats(value.chatsFolder ?? "")
  }

  onMount(() => {
    void check()
    void state.loadSettings().then(() => sync(state.settings()))
    // A server part from before the agent tools has no list of them.
    void state
      .gh()
      .tools({})
      .then((value) => setTools(value.tools))
      .catch(() => setTools([]))
  })

  const save = async (patch: Partial<Settings>) => {
    try {
      const next = await state.gh().updateSettings(patch)
      sync(next)
      void state.loadSettings()
    } catch (error) {
      ctx.toast.show({ variant: "error", title: "Couldn't save the setting", description: errorMessage(error) })
    }
  }

  const settings = () => state.settings()

  return (
    <ui.SettingsLayout title="GitHub" description="My Work, pull requests, sessions from issues, and Agent Merge.">
      <ui.SettingsSection title="GitHub CLI">
        <ui.SettingsRow
          id="github-app-gh"
          title="Connection"
          description={
            status()?.ok
              ? `Signed in as @${status()!.user} with gh ${status()!.version} (${status()!.gh})`
              : (status()?.error ?? "Checking…")
          }
        >
          <ui.Button size="small" busy={checking()} onClick={() => void check()}>
            Check again
          </ui.Button>
        </ui.SettingsRow>
      </ui.SettingsSection>
      <Show when={settings()}>
        {(value) => (
          <>
            <ui.SettingsSection title="Sessions">
              <ui.SettingsRow id="github-app-mode" title="Default mode" description="The agent of sessions started from issues and pull requests.">
                <ui.Select<SessionMode>
                  label="Default mode"
                  value={value().sessionAgent}
                  onChange={(sessionAgent) => void save({ sessionAgent })}
                  options={[
                    { value: "build", label: "Interactive" },
                    { value: "plan", label: "Plan" },
                    { value: "autopilot", label: "Autopilot" },
                  ]}
                />
              </ui.SettingsRow>
              <ui.SettingsRow id="github-app-prefix" title="Branch prefix" description="New branches for issues are named <prefix><number>-<title>.">
                <ui.TextInput label="Branch prefix" value={prefix()} onInput={setPrefix} onSubmit={() => void save({ branchPrefix: prefix() })} />
              </ui.SettingsRow>
              <ui.SettingsRow id="github-app-chats" title="Chats folder" description="Where New chat runs: a folder outside any repository, made when you start a chat.">
                <ui.TextInput label="Chats folder" value={chats()} onInput={setChats} onSubmit={() => void save({ chatsFolder: chats() })} />
              </ui.SettingsRow>
            </ui.SettingsSection>
            <ui.SettingsSection
              title="Repositories"
              footer={<span class="gha-muted">Press Enter to save a text field.</span>}
            >
              <ui.SettingsRow id="github-app-roots" title="Where to look for clones" description="Folders searched, three levels deep, for local checkouts. Comma-separated.">
                <ui.TextInput
                  label="Search folders"
                  value={roots()}
                  onInput={setRoots}
                  onSubmit={() => void save({ searchRoots: roots().split(",").map((root) => root.trim()).filter(Boolean) })}
                />
              </ui.SettingsRow>
              <ui.SettingsRow id="github-app-clone" title="Clone into" description="Where repositories you don't have locally are cloned.">
                <ui.TextInput label="Clone folder" value={cloneRoot()} onInput={setCloneRoot} onSubmit={() => void save({ cloneRoot: cloneRoot() })} />
              </ui.SettingsRow>
            </ui.SettingsSection>
            <ui.SettingsSection title="Agent Merge">
              <ui.SettingsRow id="github-app-method" title="Merge method" description="Used by Agent Merge and as the default in the merge dialog.">
                <ui.Select<MergeMethod>
                  label="Merge method"
                  value={value().mergeMethod}
                  onChange={(mergeMethod) => void save({ mergeMethod })}
                  options={[
                    { value: "squash", label: "Squash and merge" },
                    { value: "merge", label: "Merge commit" },
                    { value: "rebase", label: "Rebase and merge" },
                  ]}
                />
              </ui.SettingsRow>
              <ui.SettingsRow id="github-app-attempts" title="Agent attempts" description="How many times Agent Merge prompts the agent before asking for help.">
                <ui.Select
                  label="Agent attempts"
                  value={String(value().maxAttempts)}
                  onChange={(maxAttempts) => void save({ maxAttempts: Number(maxAttempts) })}
                  options={["2", "3", "5", "8", "12"].map((option) => ({ value: option, label: option }))}
                />
              </ui.SettingsRow>
              <ui.SettingsRow id="github-app-poll" title="Check every" description="How often Agent Merge checks CI and reviews.">
                <ui.Select
                  label="Check every"
                  value={String(value().pollSeconds)}
                  onChange={(pollSeconds) => void save({ pollSeconds: Number(pollSeconds) })}
                  options={[
                    { value: "30", label: "30 seconds" },
                    { value: "60", label: "1 minute" },
                    { value: "120", label: "2 minutes" },
                    { value: "300", label: "5 minutes" },
                  ]}
                />
              </ui.SettingsRow>
              <ui.SettingsRow id="github-app-delete" title="Delete branches after merging">
                <ui.Switch
                  label="Delete branches after merging"
                  hideLabel
                  checked={value().deleteBranch}
                  onChange={(deleteBranch) => void save({ deleteBranch })}
                />
              </ui.SettingsRow>
            </ui.SettingsSection>
          </>
        )}
      </Show>
      <Show when={tools()?.length}>
        <ui.SettingsSection
          title="Agent tools"
          footer={
            <span class="gha-muted">
              Agents in every session have these tools. A change asks first through OpenCode's approval prompt, where you
              can allow it always. No tool deletes a session, a worktree or a clone, and none sends anything to a session.
            </span>
          }
        >
          <For each={tools()}>
            {(tool) => (
              <ui.SettingsRow id={`github-app-tool-${tool.name}`} title={tool.name} description={tool.description}>
                <span class={`gha-tool-kind gha-tool-${tool.kind}`}>{TOOL_KINDS[tool.kind]}</span>
              </ui.SettingsRow>
            )}
          </For>
        </ui.SettingsSection>
      </Show>
    </ui.SettingsLayout>
  )
}
