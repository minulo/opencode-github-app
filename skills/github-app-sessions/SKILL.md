---
name: github-app-sessions
description: Use when a conversation turns into work that belongs in one GitHub repository (a change to make, a bug to fix, a pull request to continue or review, something to investigate in its code), so that the work continues in a session of its own in that repository, prepared with what the conversation decided and left for the user to send.
---

# Moving work from a chat into a repository session

A chat is for talking things through. Work on a repository belongs in a session of its own, in that repository's
worktree, where its agent has the code, the branch and the GitHub panel beside it. This skill moves the work there
without starting it: the new session waits, with its prompt in its message box, until the user reads it and sends it.

## When to use it

- The user asks for a change, a fix, a review or an investigation in a specific repository, and this conversation is
  not already a session in that repository.
- The conversation has settled what to do in a repository, and the user agrees it should be done.

Don't use it for a question you can answer here, for work in the repository this session is already in, or to start
more than one session for one request without asking.

## Steps

1. **Find the repository.** Call `github_app_repositories`. Use a repository that is cloned on this computer (it has a
   local directory). If none matches, or several could, ask the user which one; don't guess. If it isn't cloned, say
   so: the user can clone it from the GitHub panel.
2. **Look for a session that already does this.** Call `github_app_sessions`. If a session already works on the same
   issue, pull request or branch, tell the user its title instead of preparing another.
3. **Prepare the session.** Call `github_app_prepare_session` with:
   - `repo`, and `issue` or `pull` when the work is about one;
   - `prompt`: the instruction for the new session's agent, written so it makes sense on its own;
   - `handoff`: three to eight lines of what this conversation decided, the constraints and preferences the user gave,
     links, and open questions; leave out what the new agent can read from the code;
   - `title`: a short one, when there is no issue or pull request.

   OpenCode asks the user to approve it first. If the user declines, don't try again in this request.
4. **Tell the user where it is.** The session is in the GitHub panel's session list, under its repository, linked to
   this chat. Nothing has been sent: the user reads the prompt and sends it.

## Never

- Send the prepared prompt, or start the work from this conversation instead.
- Edit files in the other repository from this conversation.
- Put secrets, tokens or passwords in the prompt or the handoff.
