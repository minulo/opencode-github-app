import ui from "@opencode/ui"
import { errorMessage } from "../shared/errors"
import type { GhStatus, MergeMethod, SessionMode, Settings, ToolSummary } from "../shared/types"
import { select } from "./dialogs"
import { load, local, mounted, services, setText, typed } from "./kit"
import { button, field, muted, type Child } from "./parts"
import { useState } from "./state"

const TOOL_KINDS: Record<ToolSummary["kind"], string> = {
  read: "Reads only",
  panel: "Moves the panel",
  change: "Asks first",
}

/** The settings a search in OpenCode's settings finds. */
export const SETTING_ENTRIES: SettingEntry[] = [
  { id: "github-app-gh", title: "GitHub CLI connection", keywords: "gh auth login" },
  { id: "github-app-font", title: "Typeface of the GitHub panel", keywords: "font Ubuntu SF Pro Inter appearance text" },
  { id: "github-app-mode", title: "Default session mode", keywords: "agent autopilot plan interactive" },
  { id: "github-app-roots", title: "Where to look for clones", keywords: "repositories folders checkout" },
  { id: "github-app-method", title: "Agent Merge method", keywords: "squash rebase merge" },
]

/** What each text field shows of the settings. A server part from before New chat has no Chats folder yet. */
const TEXTS: Record<string, (settings: Settings) => string> = {
  prefix: (settings) => settings.branchPrefix,
  chats: (settings) => settings.chatsFolder ?? "",
  roots: (settings) => settings.searchRoots.join(", "),
  clone: (settings) => settings.cloneRoot,
}

const fieldKey = (name: string) => `settings:${name}`

export function settingsPage(): UiNode {
  const state = useState()
  const { Toast } = services()
  const [round, setRound] = local("settings:round", 0)
  const check = () => void setRound((value) => value + 1)
  const show = (settings: Settings | undefined) => {
    if (settings) for (const [name, read] of Object.entries(TEXTS)) setText(fieldKey(name), read(settings))
  }
  mounted("settings", () => {
    check()
    void state.loadSettings().then(() => show(state.settings()))
  })
  const connection = load<GhStatus>("settings:status", round() ? `${round()}` : undefined, () =>
    state
      .gh()
      .status({})
      .catch((error) => ({ ok: false, error: errorMessage(error) })),
  )
  // A server part from before the agent tools has no list of them.
  const tools = load("settings:tools", "1", () =>
    state
      .gh()
      .tools({})
      .catch(() => ({ tools: [] as ToolSummary[] })),
  ).latest?.tools

  const save = async (patch: Partial<Settings>) => {
    try {
      const next = await state.gh().updateSettings(patch)
      show(next)
      state.setSettings(next)
    } catch (error) {
      Toast.Show({ variant: "error", title: "Couldn't save the setting", description: errorMessage(error) })
    }
  }
  const row = (id: string, title: string, description: string | undefined, control: Child) =>
    ui.settingsRow({ id: `github-app-${id}`, title, ...(description ? { description } : {}) }, control || undefined)
  const input = (name: string, label: string, settings: Settings, patch: (value: string) => Partial<Settings>) =>
    ui.row({ w: 240 }, [field(fieldKey(name), { label, initial: () => TEXTS[name](settings), onSubmit: () => void save(patch(typed(fieldKey(name)))) })])

  const status = connection.latest
  const settings = state.settings()
  return ui.col({ gap: 24, w: "full" }, [
    ui.settingsList({ title: "GitHub CLI" }, [
      row(
        "gh",
        "Connection",
        status?.ok ? `Signed in as @${status.user} with gh ${status.version} (${status.gh})` : (status?.error ?? "Checking…"),
        button("Check again", { key: "settings:check", busy: connection.loading, onPress: check }),
      ),
    ]),
    ui.settingsList({ title: "Look" }, [
      row(
        "font",
        "Typeface",
        "The panel is in OpenCode's UI font. To change it, open Appearance and type a font's name in UI Font, such as Ubuntu or SF Pro.",
        undefined,
      ),
    ]),
    ...(settings
      ? [
          ui.settingsList({ title: "Sessions" }, [
            row(
              "mode",
              "Default mode",
              "The agent of sessions started from issues and pull requests.",
              select<SessionMode>(
                "settings:mode",
                "Default mode",
                settings.sessionAgent,
                [
                  { value: "build", label: "Interactive" },
                  { value: "plan", label: "Plan" },
                  { value: "autopilot", label: "Autopilot" },
                ],
                (sessionAgent) => void save({ sessionAgent }),
              ),
            ),
            row("prefix", "Branch prefix", "New branches for issues are named <prefix><number>-<title>.", input("prefix", "Branch prefix", settings, (branchPrefix) => ({ branchPrefix }))),
            row(
              "chats",
              "Chats folder",
              "Where New chat runs: a folder outside any repository, made when you start a chat.",
              input("chats", "Chats folder", settings, (chatsFolder) => ({ chatsFolder })),
            ),
          ]),
          ui.col({ gap: 8, w: "full" }, [
            ui.settingsList({ title: "Repositories" }, [
              row(
                "roots",
                "Where to look for clones",
                "Folders searched, three levels deep, for local checkouts. Comma-separated.",
                input("roots", "Search folders", settings, (value) => ({ searchRoots: value.split(",").map((root) => root.trim()).filter(Boolean) })),
              ),
              row("clone", "Clone into", "Where repositories you don't have locally are cloned.", input("clone", "Clone folder", settings, (cloneRoot) => ({ cloneRoot }))),
            ]),
            muted("Press Enter to save a text field."),
          ]),
          ui.settingsList({ title: "Agent Merge" }, [
            row(
              "method",
              "Merge method",
              "Used by Agent Merge and as the default in the merge dialog.",
              select<MergeMethod>(
                "settings:method",
                "Merge method",
                settings.mergeMethod,
                [
                  { value: "squash", label: "Squash and merge" },
                  { value: "merge", label: "Merge commit" },
                  { value: "rebase", label: "Rebase and merge" },
                ],
                (mergeMethod) => void save({ mergeMethod }),
              ),
            ),
            row(
              "attempts",
              "Agent attempts",
              "How many times Agent Merge prompts the agent before asking for help.",
              select(
                "settings:attempts",
                "Agent attempts",
                String(settings.maxAttempts),
                ["2", "3", "5", "8", "12"].map((value) => ({ value, label: value })),
                (value) => void save({ maxAttempts: Number(value) }),
              ),
            ),
            row(
              "poll",
              "Check every",
              "How often Agent Merge checks CI and reviews.",
              select(
                "settings:poll",
                "Check every",
                String(settings.pollSeconds),
                [
                  { value: "30", label: "30 seconds" },
                  { value: "60", label: "1 minute" },
                  { value: "120", label: "2 minutes" },
                  { value: "300", label: "5 minutes" },
                ],
                (value) => void save({ pollSeconds: Number(value) }),
              ),
            ),
            row(
              "delete",
              "Delete branches after merging",
              undefined,
              ui.switch({
                key: "settings:delete",
                label: "Delete branches after merging",
                checked: settings.deleteBranch,
                onChange: (event) => void save({ deleteBranch: event.checked ?? !settings.deleteBranch }),
              }),
            ),
          ]),
        ]
      : []),
    !!tools?.length &&
      ui.col({ gap: 8, w: "full" }, [
        ui.settingsList(
          { title: "Agent tools" },
          tools.map((tool) => row(`tool-${tool.name}`, tool.name, tool.description, muted(TOOL_KINDS[tool.kind], tool.kind === "change" ? { color: "text-base", noWrap: true } : { noWrap: true }))),
        ),
        muted(
          "Agents in every session have these tools. A change asks first through OpenCode's approval prompt, where you can allow it always. No tool deletes a session, a worktree or a clone, and none sends anything to a session.",
          { wrap: true },
        ),
      ]),
  ])
}
