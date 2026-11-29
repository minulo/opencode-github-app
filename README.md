# opencode-github-app

[![CI](https://github.com/minulo/opencode-github-app/actions/workflows/ci.yml/badge.svg)](https://github.com/minulo/opencode-github-app/actions/workflows/ci.yml)

The GitHub Copilot app experience, inside OpenCode: one place to find GitHub work, start agent sessions from it, review
pull requests, watch CI, and land changes.

It works in the OpenCode desktop app and in the terminal UI, and talks to GitHub through your existing `gh` login.

## Features

- **GitHub panel**: a tab in the session's side panel, laid out like the Copilot app's sidebar.
  - **Sessions**: chats, then every repository with its sessions under it. A session on the branch of one of your open
    pull requests shows that pull request. Repositories you have cloned but not used yet are one click away, and the
    filter also searches GitHub for repositories to clone.
  - **Pull requests**: Authored by me, Assigned to me, Involves me, and Review requests, with check status and review
    state, plus a GitHub search.
  - **Issues**: Assigned to me, Created by me, Mentioning me, and Done, with **New issue** and a GitHub search.
- **Sessions from issues and pull requests**: each session gets its own git worktree, so parallel work never collides.
  Issues get a new branch (`issue-<number>-<title>`); pull requests check out their head branch with `gh pr checkout`.
  The first prompt carries the issue or PR context: description, discussion, unresolved review threads, and failing
  checks. Repositories you don't have locally are cloned on request.
- **Session modes**: Interactive (`build`), Plan (`plan`), or Autopilot, an agent this plugin adds that works on its own
  until the task is done.
- **Pull request review**: overview, a diff of every file with existing review comments inline, checks, and
  conversation. On desktop, comment on diff lines and submit them as one review (comment, approve, or request changes).
- **CI and PR status**: the session's branch shows its pull request, checks, and review state above the composer
  (desktop) or in the sidebar (terminal), with one-click "fix failing checks" and "address review feedback" prompts
  that include the failed log excerpts and review comments.
- **Create and merge pull requests**: push the branch and open a PR with a generated title and description, then merge
  it (squash, merge or rebase, or auto-merge when ready).
- **Agent Merge**: carries a pull request to merge. It watches CI and reviews, prompts the session's agent to fix
  failing checks, merge conflicts and review feedback, keeps the branch up to date, and merges once every requirement
  passes. It stops and notifies you when it needs help, after a configurable number of attempts.

## Requirements

- OpenCode 2.4 or later
- The [GitHub CLI](https://cli.github.com), signed in with `gh auth login`
- [Node.js](https://nodejs.org) 24 (24.15 or later; 22.22.2 or later also works) to build it

## Install

Build the desktop bundle, then add the plugin to your global `~/.config/opencode/opencode.jsonc`:

```bash
npm run setup     # npm install, npm run build, then prints the line below with this folder's path filled in
```

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-github-app"],
}
```

The desktop app loads plugin GUIs from the global config only. OpenCode reloads plugins when the config changes.

Run `npm run dev` while developing: it rebuilds the desktop bundle on every change, and the desktop app reloads it.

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
- **Composer pill**: the session branch's pull request and checks, with a menu to open it, fix checks, address
  feedback, turn on Agent Merge, and merge. On a branch without a pull request, it offers to create one.
- **Side panel tabs**: the GitHub tab is pinned first in every session; pull requests and issues open as tabs beside
  it.
- **Settings → GitHub**: session mode, branch prefix, where to look for clones, where to clone, and Agent Merge
  defaults.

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
├── index.ts        Server part: RPC methods, slash commands, Autopilot agent, Agent Merge runner
├── rpc.ts          Typed RPC contract shared by every part
├── server/         gh and git, GitHub queries, worktrees, prompts, Agent Merge
├── shared/         Types and formatting shared by the UIs
├── gui.tsx         Desktop entry (built to dist/gui-experimental.cjs)
├── gui/            Desktop panel (hub.tsx, with its logic in model.ts), dialogs, composer pill, settings
├── tui.tsx         Terminal entry
└── tui/            Terminal pages, sidebar, session panel
test/               Tests that need no running OpenCode: the logic, and the desktop views against a stand-in host (host.tsx)
scripts/            What `npm run setup` prints
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The code is under the [MIT License](LICENSE).

## Limits

- OpenCode plugins can't add a left sidebar or full pages, so the GitHub panel is a tab in the side region. The plugin
  uses only the registries OpenCode documents and never reads or changes the app's own page structure.
- The GUI plugin API is experimental and may change between OpenCode releases.
- Cloud sessions and canvases from the Copilot app aren't part of this plugin.
