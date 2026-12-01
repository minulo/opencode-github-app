# Sessions beside the GitHub page

Approved on 2026-12-01.

## Why

The GitHub Copilot app makes parallel work easy because every repository and session stays on screen with its
state, the selected session's chat sits beside its pull request, and nothing runs until you send it. The plugin's
panel lost all of that as soon as you opened a page: the session list was the panel's home page, so looking at a pull
request hid it. Sessions showed only "running" or "idle", repositories could not be removed, sessions could not be
archived, every new session needed a repository, new sessions started the agent at once, and the agent had no way to
see or change any of it.

## Goals

- The session list stays on screen beside whatever GitHub page is open.
- Each row shows what the agent is doing (working, needs your approval, asked you a question, failed, finished while
  you were away, idle) and the state of the branch's pull request (open, draft, merged, closed, and its checks).
- Each session keeps its own page and opens on its pull request, or its issue or repository.
- Starting work never runs anything: new sessions get their prompt in the message box, and you press Send.
- New chat starts a conversation that belongs to no repository.
- You choose the repositories in the list: add one from disk or GitHub, remove one without touching files.
- Sessions can be archived and restored.
- The agent can list and change these through tools, with OpenCode's approval prompt for changes.

## Non-goals and anti-goals

- No tool and no button deletes a session, a worktree or a clone.
- The panel does not replace OpenCode's own session tabs.
- Nothing is sent to an agent without the user pressing Send, except the explicit actions on an existing session
  that already send ("Fix failing checks", "Address feedback", Agent Merge).

## Constraints

- OpenCode 2.4 gives plugins only the right-hand side region. A panel may draw an inner sidebar, sharing its open
  state and width with OpenCode's other panels; from 2.4.3 the user can put it at either edge.
- The app's synced data has each session's run state, pending permission requests and questions. The server's
  session records carry `busy`, `idle`, `viewed` and `archived` times and the last outcome.
- `layout.draft` opens a session with its prompt filled in and not sent; a session created by the server can have its
  composer filled once it is on screen.
- Server plugins add agent tools through `tool.transform` and ask for approval with `permission.assert`.

## Approaches considered

1. **Inner sidebar in the GitHub panel (chosen).** Sessions and the GitHub page are both visible, like the Copilot app;
   the host already offers the pattern. Costs width: about 700 pixels for both columns, and the sidebar hides with
   its toggle.
2. **A second "Sessions" tab in the side strip.** No width cost, but only one tab shows at a time, so the overview
   disappears again whenever a page is open.
3. **One column with a session switcher in the header.** Keeps the width, but states are not glanceable.

## Decisions

- On a narrow screen, in the dialog shown when no session is open, and with the inner sidebar closed, the panel is
  one column and the sidebar's content is the home page's Sessions tab.
- "Remove from list" hides the repository and its sessions from the list; adding it again, or starting a session in it,
  brings them back. Its files and sessions stay as they are.
- The list shows repositories you added and ones with sessions, minus removed ones. Every other repository found on
  disk or on GitHub is offered by Add repository instead of being listed.
- New chats run in a Chats folder, a setting that defaults to `~/OpenCode Chats`; any session outside a GitHub
  repository counts as a chat.
- Archive offers Undo in its toast. An Archived view lists archived sessions with Restore.
- Agent tools: list repositories, list sessions, add a repository, remove a repository, archive or restore a session,
  prepare a session (worktree and prompt, never sent), open a page in the panel. Reading needs no approval; every
  change asks through OpenCode's prompt, where the user can choose to always allow it.

## Left to the builder

Visual details of the glyphs and chips, the sidebar's minimum and maximum widths, how often the session list
refreshes, and the wording of tool descriptions.
