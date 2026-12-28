# Changelog

## Unreleased

- **Git keeps working after an Xcode update on a Mac.** Apple's `/usr/bin/git` refuses to run until Xcode's new licence is
  accepted, and the panel then couldn't tell which repository a folder belongs to. The plugin and `gh` now use another
  git first when there is one, such as Homebrew's or the one in Apple's Command Line Tools.

## 0.7.0

### The feel of 0.5.0 is back

- **Long names slide.** Point at a row and a name too long for it slides to its end, and goes back when you leave. The
  name of the session or repository you are in slides there and back by itself, with a rest of three seconds at each side.
- **Lists give at their ends.** Scroll past the top or bottom and the rows go a little further, then ease back. With a
  mouse wheel that has notches they do so as they reach an end, so that no notch is lost. A list's edge fades while there
  is more beyond it.
- **Cards on hover, as in the Copilot app.** Rest the pointer on a session, pull request, issue or repository and a card
  beside it shows the whole name and what else is known: state, branch, checks, people, and how the description starts.
- **Rows answer the pointer.** A repository's icon turns into an arrow that says which way it folds, changed lines and
  times make way for the buttons, faces spread, and names brighten. Folding a repository glides instead of jumping, arrows
  turn, buttons give a little under a press, and resolved conversations step back until you point at them.
- **Everything that moves goes by one clock.** Marks, the light over "Working" and the names that slide start and repeat
  together, however far apart their sessions started, and a mark that comes later joins where the others are. Selected
  names set out and return together at one speed: a shorter one waits at its end until the longest has arrived. A name
  and its card come at the same moment as you point.
- **What waits for you has a halo again**, which comes and goes around its mark. The mark itself no longer blinks.
- **A repository stays highlighted** on the pages of its pull requests and issues, not only on its own.
- **Pages fade in** as you go to them. Opening a session still changes nothing but the session.
- **Links in a row answer the pointer** with a wash and a small press, as buttons do. A list as narrow as it starts out
  shows checks as a mark alone, and has their words in the card.
- With "reduce motion" on, names and marks keep still and lists stop at their ends.

## 0.6.0

### The desktop panel, rebuilt for OpenCode 2.6

- **Needs OpenCode 2.6.4 or later.** The desktop app was rebuilt in 2.6 and no longer loads panels made for 2.4 and 2.5:
  0.5.0 shows nothing there. On 2.4 and 2.5, stay on `"opencode-github-app@0.5.0"`.
- **Everything the panel did, it does here**: the session list, pull requests and issues with their conversations, line
  comments and reviews, merging and Agent Merge, new sessions, the pills above the message box, the buttons in the chat,
  the commands and the settings. The terminal UI and the agents' tools are as they were.
- The app asks before it runs the panel for the first time, and again after each update.
- **Opening a session moves nothing.** The list goes by when a session's agent last ran, so a session you only open keeps
  its place, and the list and pages stay scrolled where they were.

### Closer to the Copilot app

- **Repository names have the whole row.** The buttons that appear when you point at a repository no longer take room
  while they are hidden, and the owner's name has only the room that the repository's leaves. Point at a name or a
  session's title to read all of it.
- **A repository without sessions is one line**, without "No sessions yet" under it.
- **A folded repository still tells you** when a session in it needs you, is working, failed or finished.
- **Clean, even type**: everything is in one weight. What is new or names the page is brighter or larger instead of
  bolder. Secondary text has the same soft but readable strength in every theme, and descriptions and comments are a
  step larger, on taller lines. Icons are as quiet as the words beside them.
- **A pull request or issue opens at once** when the pointer has rested on its row: the panel reads it meanwhile.
- A session on its repository's default branch no longer names the branch, so it takes one line.
- The settings page says how to change the panel's typeface.

### What looks different

- The app draws the panel now, so its text is in OpenCode's interface font, not your system's. You can
  type another, such as Ubuntu or SF Pro, in Settings, under Appearance, UI Font.
- Lists scroll as the app's own do, without the stretch at their ends, and a long title fades out without sliding.
- Long lines of a diff go on below instead of scrolling sideways.

## 0.5.0

### Calmer lists and type

- **Your system's typeface**, as in the Copilot app: San Francisco on a Mac, Segoe UI on Windows. The panel used
  OpenCode's Inter, which is drawn larger and wider at the same size. Weights are regular and medium.
- **Facts are words, not boxes.** Checks, reviews, labels and counts have no filled chips around them. A label is a dot
  of its colour and its name.
- **A session takes two lines, not three**, and a chat with nothing to report takes one. Its time sits at the end of the
  title. Its pull request stands for its branch, whose name shows when you point at it.
- **More room** at the sides of a page and between its rows.
- A repository's page no longer repeats the sessions that the list beside it shows, and its Open and Closed filter
  shares a line with the search.

### Buttons

- **One flat button everywhere**, in the panel and its dialogs: the same height, corners and typeface. The thing to do
  next is filled, anything else is a soft tint, and a way out has no fill. The gradients, edges and shadows are gone.
- **New issue** sits at the end of the search, with Refresh, and no longer drops onto a line of its own in a narrow panel.
- A pull request has one filled Review button. The bar under its files offers Review once you have comments to send.
- "Go to its session" is now "Go to session".

### Colour, type and touch, after the Copilot app's

- **Everything you can click answers the same way.** Pointing lays a faint wash over it, pressing deepens the wash at
  once, and letting go eases back. Nothing in the panel showed a press before. A 2-pixel ring marks where the keyboard
  is; a click never leaves one.
- **Colour only where it means something.** Working, a running shell, branch names, the chip that links a session and
  the selected repository are neutral. Green is left for open, passed and done. Only a pull request's
  icon and checks are in colour, so a failing check is no longer written on green.
- **Colours you can read in every theme.** Green, red, amber, blue and purple keep your theme's hue and share one
  lightness, for light and for dark. The dots of repository labels are toned to match.
- **Two weights and one line height.** Text sits on a 20-pixel line. A row's title is regular, and stands out only for
  something you haven't seen: a session that finished while you were away, or an unread notification.
- **Long titles** fade out at the edge, and slide to their end while you point at the row; repositories in the list too.
  A title that fits has no fade. A row's buttons take no room from its title until you need them; on a touch screen they
  always show.
- In a narrow list, a pull request's checks are a mark without words, which are in its tooltip.
- **Motion says what is happening.** The words for running work shimmer, marks that move keep in step, a list's edge
  fades while there is more beyond it, and pages fade in without jumping. With "reduce motion" on, all of it is still.
- **Merge** is the filled button only once nothing stands in its way.

## 0.4.0

### The session list's groups, as in the Copilot app

- A repository's folder is the button that folds it. While you point at its row, a chevron takes the folder's place;
  the chevron no longer sits beside it all the time. A repository that is open shows an open folder.
- A private repository keeps its lock, and Chats its speech bubble, open or folded.
- A repository's sessions line up under it: their marks under its folder, their titles under its name.
- A group's name is quieter: the weight and size of a session's title, in soft grey, brightening when you point at the
  row or its page is open. It was bold and bright.
- Beside the page, the list's buttons share its header row: Filter sessions, Add repository, Archived sessions and New
  session. The filter field is gone until you press Filter sessions; Escape, or the button again, clears it and puts it
  away. The home page's Sessions tab keeps its field.
- Add repository is no longer repeated at the end of the list; it is one of the list's buttons.

### Like the Copilot app's chat

- **Changes pill** above the composer: the lines the session's folder has added and deleted against its default
  branch, counting its commits, its edits and its new files, as `Changes +41 −2`. Its menu lists the files; with a pull
  request they open its Files tab, and without one it offers to create it.
- **Buttons in the chat**: in a session in a GitHub repository, an agent can end its reply with a button to **Create
  pull request** (or **Open pull request** once the branch has one) or **Create issue**. Pressing it opens the form,
  filled in; nothing is created until you confirm it. Agents learn it from a new skill, `github-app-offers`, whose
  description every provider lists, the Claude Agent one included. The New issue form can now open filled in.

### A repository's page

- New session (or Clone, for a repository that isn't on this computer) and New issue are icons beside Refresh in the
  page's title row, as in the session list's header. The row of buttons under the chips is gone, with Remove from list,
  which is in the repository's menu in the list, and GitHub, which is in the bar above.

### Releases and the repository

- When npm turns a release down, the release workflow's summary says what npm answered to the workflow's identity, so
  the run says what to fix on npmjs.com.
- The repository has a security policy, a code of conduct, issue forms and a pull request template. Dependabot opens
  weekly grouped updates for the npm packages and the GitHub Actions, and leaves major versions of solid-js, TypeScript
  and Vite to be taken by hand.

## 0.3.0

### Session rows say what is going on

- A session whose agent left a shell or a subagent running shows that it is running, and says what: "1 shell running".
  It used to show as idle, because OpenCode ends the agent's run while that work goes on in the background.
- Every state has a mark with a shape of its own, and says itself in words under the title: Needs approval, Asked a
  question, Working, Failed, Stopped, Done. A run that was stopped, and a run that finished and that you have seen, no
  longer look idle.
- A pull request's chip says where it stands: Merged, Closed, Draft, Checks failing, Checks running, Checks passed or
  Open. It sits on a line of its own under the title, which keeps the whole first line.
- Only what is running or waiting for you moves, and nothing moves with "reduce motion" on.

### Releases

- The release workflow stages the package on npm when npm doesn't take a direct publish from it, and its summary says
  how to approve it. A release no longer fails at the last step because npm asks for a one-time password.
- 0.2.1 was never published to npm. Its changes are in this release.

## 0.2.1

- A session shows its own page when you come to it or select its row. Opening another repository from the list while in
  a session no longer leaves that session on the other repository; the other page is one step back.
- The npm package's description matches the repository's.

## 0.2.0

The GitHub Copilot app's way of working, inside OpenCode.

### Browse GitHub in the panel

- Pull requests, issues and repositories open inside the panel, with back and forward, like browsing github.com.
- A pull request shows its conversation, reviews, commits, checks and changed files. You can comment, review, reply to
  and resolve threads, and merge.
- The panel stays on screen as you move between sessions, without covering another tab, such as a browser, that a
  session shows.

### Sessions beside the GitHub page

- The session list sits beside the page: chats, then each repository in your list with its sessions. Each row shows
  what its agent is doing and its branch's pull request with its state and checks.
- Each session keeps its own page. New session, Start from an issue and Start from a pull request create the session
  and fill in its prompt without sending it.
- New chat starts a conversation in no repository, from the + on the Chats row.
- Add repositories from GitHub or from a folder, several at once; remove one from the list without touching its files.
  A repository stays in the list after its last session is archived.
- Archive and restore sessions, with Undo.

### Pull request rows

- Labels, lines added and removed, and the faces of who worked on the branch.

### Agents

- Tools that let agents list repositories and sessions, open pages, and add or remove repositories, archive sessions
  and prepare sessions, each change after you approve it in OpenCode.
- The `github-app-sessions` skill: when a chat turns into work on one repository, its agent prepares a session there
  with a handoff of what the chat decided. The chat and the session link to each other.

### Feel

- Lists stretch past their ends and spring back; groups fold open and closed smoothly; pages fade in.
- One left edge for everything on a page, fewer separator lines, and softer tabs, chips and searches.

## 0.1.0

- My Work, issues and pull requests, reviews, CI and Agent Merge, with a licence, a contributing guide and CI for pull
  requests.
