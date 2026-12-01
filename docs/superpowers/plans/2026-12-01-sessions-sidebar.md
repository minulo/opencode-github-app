# Sessions Beside the GitHub Page: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the session list on screen beside the GitHub page, with live states, archive, a repository list the user
controls, chats outside repositories, sessions that wait for Send, and agent tools for all of it.

**Architecture:** The GitHub panel draws an inner sidebar (the host's `usePanel().sidebar`) holding a new `Sidebar`
component; the page area keeps the existing `Shell`. Session state comes from the server's session records, overlaid
with the app's synced data for live run state, approvals and questions. Navigation history becomes one per session.
The server part gains RPC methods and agent tools that share the same functions.

**Tech Stack:** TypeScript, Solid, `@opencode/plugin` 2.4 (GUI and server), GitHub CLI (`gh`), Vitest with jsdom.

**Spec:** `docs/superpowers/specs/2026-12-01-sessions-sidebar-design.md`

## Global Constraints

- Works on OpenCode 2.4 and later; anything newer than the 2.4.1 SDK typings (the sidebar's `side()`) is read only
  when present.
- No button and no tool deletes a session, a worktree or a clone.
- Creating a session never sends a prompt.
- Agent tools that change something call `permission.assert` before acting; reading tools do not.
- UI text is plain, complete sentences, as in the rest of the panel.

## Review Focus

1. The session on screen belongs to a removed repository: it stays listed, so the user can still see where they are.
2. A session on its repository's default branch, on no branch, or outside a repository: no pull request lookup, no error.
3. The app's synced data is missing (before the app mounts, in the dialog, in tests): states fall back to the server's.
4. Archiving the session on screen: allowed, and the toast's Undo restores it.
5. The host without `sidebar.side()` (OpenCode 2.4.1 and 2.4.2): the sidebar sits at the start edge.

---

### Task 1: Session states, archive, and each session's pull request

**Files:**

- Modify: `src/shared/types.ts`, `src/server/sessions.ts`, `src/index.ts`, `src/rpc.ts`, `src/server/github.ts`,
  `src/gui/model.ts`
- Test: `test/sessions.test.ts`, `test/branch-pulls.test.ts`, `test/model.test.ts`

**Interfaces:**

- Produces: `SessionEntry` gains `idleAt?`, `viewedAt?`, `outcome?`, `archived?`; `toSessionEntry(session, extras)` in
  `src/server/sessions.ts`; RPC `sessions({ archived? })`, `archiveSession({ sessionID, archived })`,
  `sessionPulls({ heads: { repo, branch }[] })` returning `{ pulls: Record<"repo\nbranch", BranchPull> }`;
  `branchPullsQuery(heads)` and `toBranchPulls(data, keys)` in `src/server/github.ts`;
  `sessionState(entry, live)` in `src/gui/model.ts` returning
  `"approval" | "question" | "working" | "failed" | "unread" | "idle"`.

- [ ] Tests: the state precedence (approval, question, working, failed, unread, idle; the session on screen is never
  unread), the entry's times and outcome, the query's aliases per repository and branch, and parsing an empty or
  missing pull request.
- [ ] Implement, run `npm test`, commit.

### Task 2: The repository list

**Files:**

- Modify: `src/shared/types.ts` (`Settings.removed`, `Settings.chatsFolder`), `src/index.ts`, `src/rpc.ts`,
  `src/gui/model.ts`
- Test: `test/model.test.ts`, `test/settings.test.ts`

**Interfaces:**

- Produces: RPC `listRepo({ repo, listed })` and `addFolder({ directory })`; `sessionTree({ sessions, repos, added,
  removed, pulls, current, filter })` returning `{ chats, folders, available }`, where `available` feeds Add repository.
- [ ] Tests: removed repositories and their sessions leave the tree except the session on screen; added repositories
  without sessions stay; `available` holds the rest, cloned first; starting a session lists its repository again.
- [ ] Implement, run `npm test`, commit.

### Task 3: One history per session

**Files:**

- Modify: `src/gui/state.ts`
- Test: `test/browse.test.tsx`

**Interfaces:**

- Produces: `state.nav` reads and writes the routed session's history (key `"window"` with no session); a session
  without history starts on `homeOf(id)`: its branch's pull request, else its issue or pull request, else its
  repository, else home. `state.goIn(sessionID, route)` writes another session's history.
- [ ] Tests: two sessions keep separate pages; a session opens on its pull request; back and forward stay within a
  session; the history survives the panel being set up again.
- [ ] Implement, run `npm test`, commit.

### Task 4: The sidebar and the two-column panel

**Files:**

- Create: `src/gui/sidebar.tsx`, `src/gui/frame.tsx`
- Modify: `src/gui/hub.tsx` (Sessions tab renders `Sidebar`; no Sessions tab beside the sidebar), `src/gui/window.tsx`,
  `src/gui/navbar.tsx`, `src/gui/style.css`, `test/host.tsx`
- Test: `test/sidebar.test.tsx`, `test/hub.test.tsx`

**Interfaces:**

- Consumes: Tasks 1 to 3.
- Produces: `Sidebar()` and `Frame(props: { session?: MountedSession })`; `useFrame()` reads `usePanel()` when there is
  one.
- [ ] Tests: rows show state glyphs and pull request chips; clicking a row opens its session; Archive calls the RPC and
  Undo restores; the Archived view lists and restores; Remove from list confirms and calls `listRepo`; Add repository
  lists available repositories; two columns when the inner sidebar is open, one otherwise.
- [ ] Implement, run `npm test`, commit.

### Task 5: New sessions wait for Send, and New chat

**Files:**

- Modify: `src/server/workspace.ts`, `src/index.ts`, `src/shared/types.ts`, `src/gui/actions.tsx`,
  `src/gui/settings.tsx`
- Test: `test/start.test.ts`, `test/details.test.tsx`, `test/sidebar.test.tsx`

**Interfaces:**

- Produces: `StartInput` and `NewSessionInput` lose `send`; `launch` and `newSession` never prompt; RPC `chatsFolder()`
  returns `{ directory }` and creates it.
- [ ] Tests: no `session.prompt` from `start` or `newSession`; the dialogs fill the composer instead; New chat opens an
  app draft in the folder the RPC returns.
- [ ] Implement, run `npm test`, commit.

### Task 6: Agent tools

**Files:**

- Create: `src/server/tools.ts`
- Modify: `src/index.ts`, `src/rpc.ts` (events `open` and `prepared`, RPC `tools()`), `src/gui/state.ts`,
  `src/gui/settings.tsx`
- Test: `test/tools.test.ts`, `test/browse.test.tsx`

**Interfaces:**

- Produces: `panelTools(api): ToolInfo[]` with names `github_app_repositories`, `github_app_sessions`,
  `github_app_add_repository`, `github_app_remove_repository`, `github_app_archive_session`,
  `github_app_prepare_session`, `github_app_open`.
- [ ] Tests: reading tools never ask; changing tools ask first and do nothing when refused; a tool cannot archive the
  session it runs in; `open` and `prepared` events move the panel and fill the composer.
- [ ] Implement, run `npm test`, commit.

### Task 7: Docs and checks

- [ ] README features and design notes; `npm run check`; mutation checks on the new tests; live check in OpenCode.
