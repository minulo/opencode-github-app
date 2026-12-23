import ui from "@opencode/ui"
import { errorMessage } from "../shared/errors"
import { newIssue, newSession } from "./actions"
import { listBody } from "./hub"
import { clearText, local, mounted, services, typed } from "./kit"
import type { ListView } from "./model"
import type { RepoTab } from "./nav"
import { chips, fact, facts, field, GUTTER, heading, icon, iconButton, icons, muted, scroll, tabs, text } from "./parts"
import { besideSessions } from "./placement"
import { sessionRow } from "./sessions"
import { useState } from "./state"

type Filter = "open" | "closed"

/**
 * A repository's page: its pull requests and issues, open or closed, with a search, as github.com/owner/repo/pulls
 * and /issues show them, and the sessions working in it.
 */
export function repoPage(repo: string, tab: RepoTab, onTab: (tab: RepoTab) => void): UiNode {
  const state = useState()
  const { Dialog, Toast } = services()
  const at = `repo:${repo}:`
  const kind = tab === "pulls" ? "pull" : "issue"
  const [filter, setFilter] = local<Filter>(`${at}filter`, "open")
  const [query, setQuery] = local(`${at}query`, "")
  const [cloning, setCloning] = local(`${at}cloning`, false)
  const searchKey = `${at}search`

  // What the app knows of the repository: whether it is cloned and pinned. One reached by a link may be unknown.
  const entry = state.repositories()?.repos.find((known) => known.repo === repo) ?? state.repoResults()?.find((known) => known.repo === repo)
  const sessions = state.sessions().filter((session) => session.repo === repo)
  const pulls = state.branchPulls()

  const view: ListView = {
    id: `repo:${repo}:${filter()}:${query()}`,
    label: `${filter()} ${tab}`,
    query: `${kind === "pull" ? "is:pr" : "is:issue"} is:${filter()} ${query()}`.trim(),
    repo,
  }

  mounted(at, () => {
    void state.loadSessions()
    if (!state.repositories()) void state.loadRepositories()
    if (!state.inbox()) void state.loadInbox()
  })

  const clone = async () => {
    setCloning(true)
    try {
      const found = await state.gh().resolveRepo({ repo })
      if (!(await Dialog.ConfirmAsync({ title: `Clone ${repo}?`, body: `Clone it into ${found.cloneTarget}?`, confirmLabel: "Clone" }))) return
      await state.gh().cloneRepo({ repo })
      void state.loadRepositories(true)
      Toast.Show({ variant: "success", title: `Cloned ${repo}` })
    } catch (cause) {
      Toast.Show({ variant: "error", title: "Couldn't clone the repository", description: errorMessage(cause) })
    } finally {
      setCloning(false)
    }
  }

  const noun = tab === "pulls" ? "pull requests" : "issues"
  return ui.col({ key: at, w: "full", grow: 1, minH: 0 }, [
    ui.col({ px: GUTTER, pt: 4, pb: 10, gap: 2, w: "full", shrink: false }, [
      ui.row({ gap: 8, align: "center", w: "full" }, [
        icon(entry?.isPrivate ? "lock" : "folder"),
        text(repo, { size: 16, lineHeight: 24, weight: "medium", color: "text-strong", noWrap: true, fadeOut: true, minW: 0, grow: 1, shrink: true }),
        // The page's actions are icons beside Refresh, as in the session list's header. GitHub is in the bar above, and
        // Remove from the list in the repository's menu in the list.
        entry?.local
          ? iconButton("new-session", "New session", { key: `${at}new`, onPress: () => newSession(repo) })
          : iconButton("download", `Clone ${repo}`, { key: `${at}clone`, busy: cloning(), onPress: () => void clone() }),
        iconButton(icons.newIssue, "New issue", { key: `${at}issue`, onPress: () => newIssue(repo) }),
        iconButton("refresh", "Refresh", {
          key: `${at}refresh`,
          busy: state.listLoading(`${kind}/${view.id}`),
          onPress: () => {
            void state.loadList(kind, view, true)
            void state.loadSessions(true)
          },
        }),
      ]),
      !!entry?.description && muted(entry.description, { wrap: true }),
      facts([
        entry?.local ? fact(`local${entry.local.branch ? ` · ${entry.local.branch}` : ""}`, "muted", { help: entry.local.directory }) : fact("not cloned"),
        entry?.isPrivate && fact("private"),
        entry?.isFork && fact("fork"),
        entry?.isArchived && fact("archived"),
      ]),
    ]),
    tabs(
      `${at}tabs`,
      tab,
      [
        { id: "pulls", label: "Pull requests", ...(entry?.openPulls ? { badge: entry.openPulls } : {}) },
        { id: "issues", label: "Issues", ...(entry?.openIssues ? { badge: entry.openIssues } : {}) },
      ],
      onTab,
    ),
    ui.row({ px: GUTTER, py: 10, gap: 8, align: "center", w: "full", shrink: false }, [
      ui.box({ ml: -6, shrink: false }, [
        chips(
          `${at}state`,
          filter(),
          [
            { id: "open", label: "Open" },
            { id: "closed", label: "Closed" },
          ],
          setFilter,
        ),
      ]),
      field(searchKey, {
        label: `Search ${noun}`,
        placeholder: `Search ${noun}, then press Enter`,
        search: true,
        changed: (value) => {
          if (!value) setQuery("")
        },
        onSubmit: () => void setQuery(typed(searchKey).trim()),
        onEscape: () => {
          clearText(searchKey)
          setQuery("")
        },
      }),
    ]),
    scroll(`${at}${tab}:scroll`, [
      // Beside the page, the session list already shows them.
      ...(!besideSessions() && sessions.length > 0 && filter() === "open" && !query()
        ? [
            heading("Sessions", sessions.length),
            ...sessions.map((session) => sessionRow(at, { ...session, pull: session.branch ? pulls[`${repo}\n${session.branch}`] : undefined }, { showRepo: false })),
            heading(tab === "pulls" ? "Pull requests" : "Issues"),
          ]
        : []),
      ...listBody(at, kind, view, { failed: `Couldn't load ${repo}.`, none: `No ${filter()} ${noun}${query() ? " match." : "."}`, showRepo: false }),
    ]),
  ])
}
