# GitHub Hub in the Right-Side Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the GitHub sidebar out of the injected left dock into OpenCode's supported side panel, laid out like the GitHub Copilot app: Sessions (Chats and repositories), Pull requests, Issues.

**Architecture:** A pure view-model module decides grouping, filters and matching and is unit-tested. One Solid component renders it inside a pinned side-panel tab using the host's UI kit. Pull request and issue details keep opening as their own tabs. Nothing reads or writes the host's DOM.

**Tech Stack:** TypeScript, Solid, `@opencode/plugin` 2.4 (GUI part is experimental), Vite for the desktop bundle, Vitest for tests, GitHub through the `gh` CLI.

**Spec:** Minh's request of 2026-11-29: replicate the GitHub Copilot app workflow in OpenCode because the company is aligning on OpenCode; fix the four defects; move the sidebar to the right side if that future-proofs it. Reference layout: the Copilot app installed on his Mac (sidebar: New, Pull requests, Issues, Automations, Customize; Projects; Sessions with Chats and a repository → sessions tree).

## Global Constraints

- OpenCode 2.4 or later. `Panel.region` only accepts `"side"`; there is no left region and no full-page registry.
- No DOM queries against the host (`document.querySelector` on host elements, `MutationObserver`, portals into host nodes).
- GitHub access only through the existing `gh` login. No new secrets, no tokens in config.
- RPC changes are additive: the terminal part keeps working unchanged.
- Every logic change has a test that failed first. Run `npm test`, `npm run typecheck` and `npm run build` before calling a task done.
- No commits or pushes unless Minh asks.

## Review Focus

- No session is open (Home screen): the titlebar button and `/work` still open the hub, in a dialog.
- `gh` is missing or logged out: the hub shows the error and how to fix it, not an empty list.
- The side panel is at its narrowest: rows wrap instead of overflowing.
- Fifty or more local repositories: the Sessions tree stays short (repositories without sessions are collapsed) and the filter finds any of them.
- One GitHub search fails or is rate-limited: that list shows the error with a retry; the other lists keep their data.

---

## Done before this plan (defects)

- [x] `src/shared/resilient.ts` + `test/resilient.test.ts`: every RPC call retries while OpenCode reloads the plugin (`rpc.unavailable`). Replaces `retryUnavailable`.
- [x] `src/server/checkouts.ts` + tests: a copy in a parked folder (`_to_delete`, `Archive`, `.Trash`…) no longer shadows a working checkout; `findLocal` and `localCheckouts` use it.
- [x] `src/server/catalog.ts` + tests: a renamed repository is one row.
- [x] `src/server/repos.ts` `canonicalRoots` + tests: search roots are de-duplicated and spelled as the file system spells them.
- [x] `src/server/workspace.ts` `prepareSession` + tests: each new session gets its own branch.

## Found while checking in the desktop app

- [x] `PullView`, `IssueView`, `MergeDialog` and `AgentMergeDialog` took their pull request or issue in a prop named `ref`. Solid's compiler turns a prop of that name on a component into a ref-forwarding function, so the value never arrived: every pull request tab, issue tab and merge dialog failed ("Couldn't load undefined#undefined"), in v0.1.0 as well. The prop is now `item`. `test/details.test.tsx` renders all four through the panel, the no-session window and the dialogs, and checks what the server is asked for.
- [x] A dialog that holds a form was cut off below its first field: the host's `normal` size is a fixed 480 by 368 box. In the new session dialog only the prompt box showed, with the title, workspace and mode below the fold. Form dialogs now use `fit`, which is as tall as its content; the notifications list keeps `normal`.
- [x] A switch in a dialog put its name in a narrow column beside its description. Each one is now a row of the plugin's own (`Toggle`): name and description on the left, the host's switch with `hideLabel` on the right, and the text flips the switch.
- [x] "Edit the prompt before sending" made the worktree and then opened an app draft for it, and OpenCode 2.4.2 ran that draft in the project's main checkout on its current branch. Seen with issue 8 of the lab repository: the draft's location bar showed the main checkout, and the session it created had that directory. `launch` now creates the session in the worktree whether or not the prompt is sent, and the panel puts a held-back prompt into that session's composer (`fillComposer`). `test/start.test.ts` and `test/details.test.tsx` cover both halves.
- [x] The create pull request dialog showed its title and base branch fields without names: the host's text input keeps its label for screen readers only. Both are wrapped in `Field` now.
- [x] Archived sessions stayed in the panel's session tree. `listed` (`src/server/sessions.ts`) leaves them out, as OpenCode's session search does.
- [x] The repository list counted links whose worktree had been removed ("2 linked" with no worktree left), while the work lists already left them out. `liveLinks` (`src/server/workspace.ts`) is now the one rule for which stored links count.

### Task 1: View model

**Files:**

- Create: `src/gui/model.ts`
- Test: `test/model.test.ts`

**Interfaces:**

- Produces:
  - `type SessionNode = SessionEntry & { pull?: PullSummary }`
  - `type Folder = { repo: string; entry?: RepoEntry; sessions: SessionNode[] }`
  - `sessionTree(input: { sessions: readonly SessionEntry[]; repos: readonly RepoEntry[]; pulls: readonly PullSummary[]; filter?: string }): { chats: SessionNode[]; folders: Folder[]; more: RepoEntry[] }`
  - `type ListView = { id: string; label: string; query: string }`
  - `PULL_VIEWS: readonly ListView[]` — `authored` "Authored by me" `is:open is:pr author:@me`; `assigned` "Assigned to me" `is:open is:pr assignee:@me`; `involved` "Involves me" `is:open is:pr involves:@me`; `reviews` "Review requests" `is:open is:pr review-requested:@me`
  - `ISSUE_VIEWS: readonly ListView[]` — `assigned` "Assigned to me" `is:open is:issue assignee:@me`; `created` "Created by me" `is:open is:issue author:@me`; `mentioned` "Mentioning me" `is:open is:issue mentions:@me`; `done` "Done" `is:closed is:issue involves:@me`

- [ ] **Step 1:** Write failing tests in `test/model.test.ts`: sessions without a repository are chats, newest first; a repository's sessions are nested under it, folders ordered by their newest session; a pinned repository with no sessions is a folder with an empty list; cloned repositories without sessions land in `more` and never in `folders`; a session whose repository and branch match an open pull request's `repo` and `headRef` carries that pull request; the filter keeps a folder when the repository name or one of its sessions matches, and drops the rest.
- [ ] **Step 2:** Run `npx vitest run test/model.test.ts`; expect failures on a stub that returns empty lists.
- [ ] **Step 3:** Implement `sessionTree` and the two view lists in `src/gui/model.ts`.
- [ ] **Step 4:** Run `npm test`; expect every test to pass.

### Task 2: Hub state

**Files:**

- Modify: `src/gui/state.ts`

**Interfaces:**

- Consumes: `ListView` from Task 1.
- Produces on the state object: `lists: Record<string, { items: Item[]; at: number } | { error: string; at: number }>`, `listLoading(key: string): boolean`, `loadList(kind: "pull" | "issue", view: ListView, refresh?: boolean): Promise<void>` (key is `` `${kind}/${view.id}` ``, calls `gh().search({ query: view.query })`, keeps items of that kind), and `openWork(): void` (opens the hub tab of the current session, or the dialog when there is none).
- Removes: `dockOpen`, `setDockOpen`, `toggleDock`.

- [ ] **Step 1:** Make the changes; `npm run typecheck` must pass once Tasks 3 and 4 no longer use the removed members.

### Task 3: Hub component

**Files:**

- Create: `src/gui/hub.tsx` (takes over the rows, repository detail and notifications dialog from `src/gui/dock.tsx`)
- Delete: `src/gui/dock.tsx`
- Modify: `src/gui/actions.tsx` (add `newIssue(ctx: Ctx, repo?: string): void`, a dialog over the existing `createIssue` RPC)
- Modify: `src/gui/style.css` (remove `.gha-dock-host`, `.gha-dock-resize` and the dock width variable; add hub navigation and tree rules)

**Interfaces:**

- Consumes: `sessionTree`, `PULL_VIEWS`, `ISSUE_VIEWS` (Task 1); `lists`, `loadList`, `listLoading` (Task 2).
- Produces: `Hub(props: { onOpen: (item: Item) => void }): JSX.Element`.

- [ ] **Step 1:** Header: GitHub mark, `@viewer`, **New session**, notifications, refresh. A `gh` problem from the `status` RPC replaces the body with the message and a retry.
- [ ] **Step 2:** Navigation with three views: **Sessions**, **Pull requests**, **Issues**; the choice is kept in `localStorage` under `gha.hub.view`.
- [ ] **Step 3:** Sessions view: filter box; **Chats**; one collapsible folder per `folders` entry with its sessions or "No sessions yet", and New session / open repository / menu on the row; a collapsed "More repositories on this computer (N)" for `more`; Enter in the filter searches GitHub for repositories to clone.
- [ ] **Step 4:** Pull requests and Issues views: one chip per view from Task 1, the list for the chosen chip, error with retry, empty text. Issues has **New issue**.
- [ ] **Step 5:** `npm run typecheck` and `npm run build`.

### Task 4: Panel wiring

**Files:**

- Modify: `src/gui/window.tsx`

- [ ] **Step 1:** List the hub as tab `work` in the existing `Panel` (`pinned: true`, `closable: false`) and render `Hub` for it. The panel keeps `wide: true` and sets no width of its own, because pull request diffs share the panel and want the room.
- [ ] **Step 2:** The titlebar item, the `/work` command and the panel menu item call `state.openWork()`. Remove the `Slot` registration and the `DockSlot` import. The no-session dialog renders `Hub`.
- [ ] **Step 3:** `grep -rn "querySelector\|MutationObserver\|Portal" src/gui` returns nothing.

### Task 5: Verify on the Mac and document

- [x] **Step 1:** `npm install` (adds Vitest to the lockfile), `npm test`, `npm run typecheck`, `npm run build`.
- [x] **Step 2:** In the desktop app (OpenCode 2.4.2, macOS), against the lab repository `minulo-lab/merge-queue-lab`:
  - the pinned GitHub tab; every list of Sessions, Pull requests and Issues; both GitHub search boxes; a repository's detail; the notifications dialog;
  - a pull request tab with Overview, Files and Checks, and an issue tab;
  - the title-bar button, which shows and hides the panel and, on Home, opens the GitHub window with a pull request page inside it;
  - two blank sessions in a row, which got the branches `issue-session-work` and `issue-session-work-2` in worktrees of their own;
  - a session from a pull request with the prompt held back: worktree on the pull request's branch, session in that worktree, prompt in its composer, nothing sent;
  - "Go to its session", the session's pull request chip in the tree and in the composer;
  - the new session, new issue, start, merge, Agent Merge, review and create pull request dialogs, each opened and cancelled.
  - the test sessions archived and their worktrees removed: they leave the session tree, and the repository list stops counting their links.
- [x] **Step 3:** Update `README.md` (Desktop section, Limits) to describe the right-side hub.

Not exercised in the desktop app, because each of them changes something on GitHub: submitting a review or a comment, creating an issue or a pull request, merging, and Agent Merge turned on. Sending a prompt to an agent was not tested on purpose either. Not looked at: the settings page, the terminal UI, and the create pull request dialog after its two field names were added (a view test covers them).
