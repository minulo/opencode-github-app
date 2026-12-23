import ui from "@opencode/ui"
import { errorMessage } from "../shared/errors"
import type { RepoEntry } from "../shared/types"
import { addRepos } from "./actions"
import { choice, frame, openDialog, type DialogView } from "./dialogs"
import { mounted, services } from "./kit"
import { sessionTree } from "./model"
import { button, empty, field, heading, icon, muted, scroll, text } from "./parts"
import { useState } from "./state"

/**
 * Asks which repositories to add to the list: a checklist of the ones found on disk and on GitHub, added together,
 * and a folder on this computer, added at once.
 */
export function addRepository() {
  openDialog("list", addRepositoryDialog)
}

function addRepositoryDialog(view: DialogView): UiNode {
  const state = useState()
  const { Server, Toast, Workspace } = services()
  const [filter, setFilter] = choice(view, "filter", "")
  const [busy, setBusy] = choice(view, "busy", false)
  const [error, setError] = choice<string | undefined>(view, "error", undefined)
  /** The repositories ticked, in the order they were ticked. A filter that hides one leaves it ticked. */
  const [ticked, setTicked] = choice<string[]>(view, "ticked", () => [])
  const toggle = (repo: string) => {
    if (!busy()) setTicked((list) => (list.includes(repo) ? list.filter((name) => name !== repo) : [...list, repo]))
  }

  mounted("repositories", () => {
    if (!state.repositories()) void state.loadRepositories()
    void state.searchRepositories("")
  })

  const { available } = sessionTree({
    sessions: state.sessions(),
    repos: state.repositories()?.repos ?? [],
    added: state.settings()?.pinned,
    removed: state.settings()?.removed,
    filter: filter(),
  })
  /** What a search of GitHub found that is neither in the list nor offered already. */
  const found = state.repoResults()?.filter((entry) => !state.inList(entry.repo) && !available.some((offered) => offered.repo === entry.repo)) ?? []

  /** Adds every ticked repository in one go. When that fails, the dialog stays open with the ticks as they were. */
  const add = async () => {
    setBusy(true)
    const added = await addRepos(ticked())
    setBusy(false)
    if (added) view.close()
  }

  const pick = async () => {
    setError(undefined)
    const directory = await Workspace.PickDirectoryAsync({ title: "Choose a repository's folder" })
    if (!directory) return
    setBusy(true)
    try {
      const added = await state.gh().addFolder({ directory })
      void state.loadSettings()
      void state.loadRepositories(true)
      // The folder's repository is in the list now; the rest of the checklist stays as it was.
      setTicked((list) => list.filter((name) => name !== added.repo))
      Toast.Show({ variant: "success", title: `Added ${added.repo} to the list`, description: added.directory })
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  const entry = (repo: RepoEntry) => {
    const on = ticked().includes(repo.repo)
    return ui.row(
      {
        key: `${view.key}repo:${repo.repo}`,
        w: "full",
        px: 8,
        py: 6,
        gap: 10,
        align: "center",
        radius: 6,
        shrink: false,
        role: "checkbox",
        label: repo.repo,
        selected: on,
        focusable: true,
        disabled: busy(),
        hover: "surface-hover",
        press: "surface-press",
        ...(on ? { fill: "surface-selected" as const } : {}),
        onPress: () => toggle(repo.repo),
      },
      [
        ui.box({ w: 16, h: 16, radius: 4, center: true, shrink: false, ...(on ? { fill: "surface-inverse" as const } : { border: "border-strong" as const }) }, [
          on && ui.icon("check", { size: 14, color: "bg-base" }),
        ]),
        icon(repo.isPrivate ? "lock" : repo.isFork ? "fork" : "folder", "icon-weak"),
        ui.col({ grow: 1, minW: 0, shrink: true }, [
          text(repo.repo, { noWrap: true, fadeOut: true }),
          muted(repo.local ? repo.local.directory : "Not cloned on this computer", { noWrap: true, fadeOut: true }),
        ]),
      ],
    )
  }
  const group = (title: string, repos: RepoEntry[]) => (repos.length ? [heading(title, repos.length, 8), ...repos.map(entry)] : [])

  const count = ticked().length
  const waiting = state.repoSearching() || state.repositoriesLoading()
  return frame({
    title: "Add a repository",
    description: "Tick the repositories to show in the session list, then add them together. Adding changes nothing on disk or on GitHub.",
    fill: true,
    children: [
      // The folder has to be on the computer the sessions run on.
      Server.IsLocal() &&
        ui.row({ gap: 10, align: "center", w: "full", shrink: false }, [
          button("Choose a folder…", { key: `${view.key}folder`, icon: "folder", disabled: busy(), onPress: () => void pick() }),
          muted("A folder you choose is added at once.", { wrap: true, shrink: true }),
        ]),
      !!error() && muted(error()!, { color: "status-danger", wrap: true, selectable: true }),
      ui.row({ gap: 8, align: "center", w: "full", shrink: false }, [
        field(`${view.key}search`, {
          label: "Filter repositories",
          placeholder: "Filter, or press Enter to search GitHub",
          search: true,
          changed: (value) => void setFilter(value),
          onSubmit: (value) => void state.searchRepositories(value),
        }),
        waiting && ui.loader({ size: 14 }),
      ]),
      scroll(`${view.key}scroll`, () => [
        ...group("On this computer", available.filter((repo) => repo.local)),
        ...group("On GitHub", available.filter((repo) => !repo.local)),
        ...group("Found on GitHub", found),
        !!state.repoSearchError() && empty(state.repoSearchError()!),
        !available.length &&
          !found.length &&
          !waiting &&
          empty(filter().trim() ? "Nothing here matches. Press Enter to search GitHub." : "Every repository found on this computer and on GitHub is in the list."),
      ]),
    ],
    footer: [
      button("Close", { key: `${view.key}close`, variant: "ghost", onPress: view.close }),
      button(count === 0 ? "Add repositories" : count === 1 ? "Add 1 repository" : `Add ${count} repositories`, {
        key: `${view.key}add`,
        variant: "contrast",
        icon: "check",
        busy: busy(),
        disabled: !count,
        onPress: () => void add(),
      }),
    ],
  })
}
