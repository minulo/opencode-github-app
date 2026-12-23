# opencode-github-app

[![CI](https://github.com/minulo/opencode-github-app/actions/workflows/ci.yml/badge.svg)](https://github.com/minulo/opencode-github-app/actions/workflows/ci.yml)

The GitHub Copilot app experience, inside OpenCode: one place to find GitHub work, start agent sessions from it, review
pull requests, watch CI, and land changes.

It works in the OpenCode desktop app and in the terminal UI, and talks to GitHub through your existing `gh` login.

[![The GitHub panel in the OpenCode desktop app: a session started from an issue, the agent fixing it, a comment on a teammate's diff, and a pull request ready to merge](docs/demo/preview.gif)](docs/demo/demo.mp4)

[Watch the full demo](docs/demo/demo.mp4) (80 seconds, captions, no sound). Recorded in OpenCode 2.5.1 with sample data
and a scripted agent.

## Features

- **GitHub panel**: a tab in the session's side panel, laid out like the Copilot app: the session list beside the
  GitHub page (desktop, while the panel's inner sidebar is open; **Show sessions** and **Hide sessions** toggle it,
  and its edge drags). On a narrow window, in the dialog, and with the inner sidebar closed, the list is the home
  page's **Sessions** tab instead.
  - **Sessions**: chats, then each repository in the list with its sessions under it. Every row shows what its agent is
    doing, as a mark with a shape of its own and in words: needs your approval, asked you a question, working, running
    a shell or a subagent in the background, failed, stopped, done while you were away, finished, or idle. Under it is
    its branch's pull request, saying where it stands: merged, closed, draft, or whether its checks are passing,
    failing or still running; the chip opens that session on its pull request. A repository's
    row opens the repository; the one on screen is highlighted. The chevron folds its
    sessions away.
  - **Each session keeps its own page**: switching sessions switches the panel, as in the Copilot app. A session opens
    on its branch's pull request, else the issue or pull request it was started from, else its repository.
  - **Your list**: it holds the repositories you added and every repository you have had a session in, which stays
    even after its sessions are archived. **Add repository** is a checklist of
    the repositories found on disk and on GitHub, and of a search of GitHub: tick several and add them together. A
    folder you choose on this computer is added at once. **Remove from the list** hides a repository and its sessions
    until you add it again; nothing is deleted.
  - **Archive** a session from its row, with **Undo** in the toast; **Archived sessions** lists them with **Restore**.
  - **New chat**, the **+** on the Chats row, starts a conversation in no repository, in the Chats folder
    (`~/OpenCode Chats` unless you change it).
  - **Pull requests**: Authored by me, Assigned to me, Involves me, and Review requests, with check status and review
    state, labels, lines added and removed, and the faces of who worked on the branch, plus a GitHub search.
  - **Issues**: Assigned to me, Created by me, Mentioning me, and Done, with **New issue** and a GitHub search.
- **Browse GitHub without leaving the panel** (desktop): repositories, pull requests and issues are pages of the
  panel, as they are pages of github.com. A trail (`GitHub / owner/repo / Pull requests / #12`) shows where you are,
  Back and Forward retrace your steps, and a tab of a pull request is part of the page's address. `#12`,
  `owner/repo#12` and github.com links in what people wrote open in the panel; with Ctrl or ⌘ held they go to the
  browser. Every page has **Copy link** and **Open on GitHub**.
  - **Conversation**: a pull request reads top to bottom as on GitHub: description, commits, comments, reviews with
    their threads and the code they are about, and events such as review requests, renames and force-pushes. Reply to
    a thread, resolve it, or hand it to the session's agent. A merge box at the end says what stands in the way:
    reviews, checks, conflicts, a branch that is behind.
    **Comments and reviews** above the timeline leaves out commits and events on a busy pull request.
  - **Commits**, **Checks** and **Files changed** are the page's other tabs. Checks are grouped, failing first, with
    the ones that passed folded away while something needs attention, and **Re-run failed**.
  - **Comment, close and reopen** pull requests and issues from their pages.
  - **The panel stays with you**: it follows you from session to session, so a new session opens with it beside it.
    The page you are on, a comment you are writing and line comments waiting for a review are kept for as long as the
    window is open. Text that could not be sent stays in its box.
- **Sessions from issues and pull requests**: each session gets its own git worktree, so parallel work never collides.
  Issues get a new branch (`issue-<number>-<title>`); pull requests check out their head branch with `gh pr checkout`.
  The first prompt carries the issue or PR context: description, discussion, unresolved review threads, and failing
  checks. Repositories you don't have locally are cloned on request.
- **Nothing runs until you press Send**: a new session, from an issue, a pull request or **New session**, opens with its
  prompt in the message box. The terminal, which can't fill its message box, asks before sending.
- **Agent tools**: agents in every session can list the repositories and sessions (with their states and pull
  requests), add or remove a repository, archive or restore a session, prepare a session, and show a page in the
  panel beside them. Every change asks first through OpenCode's approval prompt, where you can allow it always; a
  prepared session waits for you to send its prompt. No tool deletes a session, a worktree or a clone.
- **Chats that hand work to a repository**: the plugin gives agents the `github-app-sessions` skill. When a chat turns
  into work on one repository, the agent finds it, checks no session already does that work, and prepares a session
  there with a handoff of what the chat decided after its prompt. It asks you first and sends nothing. The session's
  row links back to its chat, and the chat's row links to the sessions it started. A skill of the same name in your
  own skills folders takes its place.
- **Session modes**: Interactive (`build`), Plan (`plan`), or Autopilot, an agent this plugin adds that works on its own
  until the task is done.
- **Pull request review**: a diff of every file with existing review comments inline, checks, and conversation. On
  desktop, comment on diff lines and submit them as one review (comment, approve, or request changes).
- **CI and PR status**: the session's branch shows its pull request, checks, and review state above the composer
  (desktop) or in the sidebar (terminal), with one-click "fix failing checks" and "address review feedback" prompts
  that include the failed log excerpts and review comments.
- **Create and merge pull requests**: push the branch and open a PR with a generated title and description, then merge
  it (squash, merge or rebase, or auto-merge when ready).
- **Pull requests and issues offered in the chat** (desktop): in a session in a GitHub repository, an agent that has
  pushed a branch with no pull request, or found something worth an issue, ends its reply with a button: **Create pull
  request** (or **Open pull request** once there is one) or **Create issue**. The button opens the form, filled in;
  nothing is created until you confirm it there. Agents learn it from the plugin's `github-app-offers` skill, whose
  description every provider lists, the Claude Agent one included; in the terminal the offer shows as a small block of
  JSON.
- **Agent Merge**: carries a pull request to merge. It watches CI and reviews, prompts the session's agent to fix
  failing checks, merge conflicts and review feedback, keeps the branch up to date, and merges once every requirement
  passes. It stops and notifies you when it needs help, after a configurable number of attempts.

## Requirements

- OpenCode 2.6.4 or later. The desktop app was rebuilt in 2.6 and takes panels of another kind, so on 2.4 and 2.5 use the
  last release for them: `"opencode-github-app@0.5.0"`.
- The [GitHub CLI](https://cli.github.com), signed in with `gh auth login`
- [Node.js](https://nodejs.org) 22.12 or later, only to build it from a clone

## Install

Add the plugin to your global `~/.config/opencode/opencode.jsonc`, the one the desktop app reads plugin panels from:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-github-app"],
}
```

OpenCode installs it from npm and reloads plugins when the config changes. Pin a release with
`"opencode-github-app@0.6.0"`. The plugin then appears under **Settings → Extensions → Plugins**.

The desktop app asks *Enable plugin "GitHub"?* before it runs the panel for the first time, and again after each update,
because the answer holds for the plugin's files as they are. The panel asks for one permission, `server-rpc`: to talk to
this plugin's own server part, which is what runs `gh`.

### From a clone

To run your own copy, for example to work on it, build the desktop panel and point the config at the folder instead:

```bash
npm run setup     # npm install, npm run build, then prints the line below with this folder's path filled in
```

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-github-app"],
}
```

Run `npm run dev` while developing: it rebuilds the desktop panel on every change. Then press **Reload** in **Settings →
Extensions → Plugins**, or start the desktop app with `--plugin-hot` and it reloads the panel by itself.

OpenCode reloads the server part (`src/index.ts` and the files it imports) whenever one of them is saved. If a reload
fails with `Export named '…' not found in module '…'`, the entry file was loaded before the module that gained the
export was saved, and OpenCode 2.4.2 goes on failing after that module is saved too: the runtime keeps its old copy.
Save `src/index.ts` once without that import and then with it again, or restart OpenCode. OpenCode's log
(`~/.local/share/opencode/log/opencode.log` on macOS) shows each attempt as `loading plugin` and each failure as
`failed to load plugin`.

Before a change is done, run `npm run check`: the docs lint, the type check, the tests and the build, which is what CI
runs on a pull request. [CONTRIBUTING.md](CONTRIBUTING.md) has the whole path from a clone to a merged pull request.

## Desktop

- **Titlebar**: **GitHub** shows the GitHub panel in the session's side region, or hides the region when the panel is
  already showing. Outside a session it opens the panel in a dialog.
- **Composer pills**: **Changes**, the lines the session's folder has added and deleted against its default branch
  (commits, edits and new files), with a menu of the files that opens the pull request's Files tab, or offers to create
  the pull request; and the session branch's pull request and checks, with a menu to open it, fix checks, address
  feedback, turn on Agent Merge, and merge. On a branch without a pull request, it offers to create one.
- **Side panel tabs**: the GitHub tab is pinned first in every session. Pull requests and issues open inside it;
  **Open in a tab of its own** in a page's menu puts one beside it instead.
- **Links**: a github.com link to a pull request or issue that OpenCode hands to the plugin opens in the panel.
- **Settings → GitHub**: session mode, branch prefix, the Chats folder, where to look for clones, where to clone, Agent
  Merge defaults, and the agent tools with what each may do.

## Commands

| Desktop and terminal | What it does |
| --- | --- |
| `/work` | Open the GitHub panel |
| `/pr` | Open this branch's pull request |
| `/issue [number or URL]` | Start a session from an issue |
| `/pr-session [number or URL]` | Start a session from a pull request |
| `/review-pr` | Review a pull request with the agent (Plan mode, no edits) |
| `/create-pr` | Push the branch and open a pull request |
| `/merge-pr` (terminal), palette (desktop) | Merge this branch's pull request |
| `/agent-merge` (terminal), palette (desktop) | Turn Agent Merge on or off |

The server also adds these to every session: `/github-fix-checks`, `/github-address-feedback`, `/github-review`,
`/github-create-pr`, `/github-agent-merge`, and `/github-issue`.

### Terminal keys

- **My Work**: `↑↓`/`jk` move, `enter` open, `s` start a session, `v` review with the agent, `g` go to the item's
  session, `o` open on GitHub, `/` filter, `r` refresh, `esc` back.
- **Pull request**: `1`–`4` tabs, `jk` move or scroll, `s` session, `v` review, `f` fix checks, `e` address feedback,
  `A` Agent Merge, `a` approve, `x` request changes, `c` comment, `m` merge, `g` session, `o` browser, `esc` back.

## Options

Optional, in the plugin's entry in `opencode.jsonc`:

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-github-app",
      "options": {
        "gh": "/opt/homebrew/bin/gh",
        "searchRoots": ["~/code"],
        "cloneRoot": "~/code",
        "chatsFolder": "~/OpenCode Chats",
        "branchPrefix": "issue-",
        "sessionAgent": "build",
        "mergeMethod": "squash",
        "maxAttempts": 5,
        "pollSeconds": 60,
        "deleteBranch": true,
      },
    },
  ],
}
```

Settings changed in **Settings → GitHub** take precedence over these defaults.

## Layout

```text
src/
├── index.ts        Server part: RPC methods, slash commands, agent tools, Autopilot agent, Agent Merge runner
├── rpc.ts          Typed RPC contract shared by every part
├── server/         gh and git, GitHub queries, worktrees, prompts, agent tools (tools.ts), Agent Merge
├── shared/         Types and formatting shared by the UIs
├── gui/            Desktop panel, in OpenCode's own `ui.*` elements: init.ts adds everything to the window; frame.ts puts
│                   sessions.ts (the session list) beside one page at a time (hub, repo, pull, issue); kit.ts holds what
│                   the panel knows and draws it again when that changes, parts.ts the buttons, rows and fields; nav.ts is
│                   each session's history, model.ts the list and states, conversation.ts orders a timeline as GitHub does
├── tui.tsx         Terminal entry
└── tui/            Terminal pages, sidebar, session panel
gui/                The panel's manifest (plugin.toml) and icons, and init.js, which `npm run build` makes from src/gui
test/               Tests that need no running OpenCode: the logic, and in panel/ the built panel in a stand-in for the app
scripts/            The panel's build, what `npm run setup` prints, and the release's publish step
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The code is under the [MIT License](LICENSE).

## Limits

- OpenCode plugins can't add a left sidebar or full pages, so the GitHub panel is a tab in the side region, with the
  session list in the panel's inner sidebar. The plugin uses only the registries OpenCode documents and never reads or
  changes the app's own page structure.
- The GUI plugin API is experimental and may change between OpenCode releases.
- The panel is drawn by the app itself, so its text is in the interface and code fonts chosen in OpenCode's settings.
  To change it, type a font's name in Settings, under Appearance, UI Font, such as Ubuntu or SF Pro.
- A diff's long lines go on below instead of scrolling sideways.
- Cloud sessions and canvases from the Copilot app aren't part of this plugin.
