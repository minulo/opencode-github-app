---
name: github-app-offers
description: In a GitHub repository, after you push a branch with no pull request, or find a problem worth an issue you won't fix now, end your reply with a fenced github-app block, {"action":"create-pull"} or {"action":"create-issue","title":"…","body":"…"}. The user sees it as a button that opens a form to confirm.
---

# Offering a pull request or an issue as a button

The GitHub panel draws a fenced `github-app` block of JSON at the end of your reply as a button, like the GitHub
Copilot app's. Pressing it only opens a form, filled in, that the user checks and confirms: nothing is created from
the block itself.

## When

- You have pushed a branch that has no pull request yet, or the user asks for one: offer a pull request.
- You found a problem worth tracking that you won't fix now, or the user asks for an issue: offer an issue.

Offer at most one per reply, only when it fits, and never in place of doing what the user asked. Don't explain the
block; the user sees a button, not the JSON.

## The blocks

A pull request for the session's branch. The button follows the branch: it opens the pull request once there is one.

```github-app
{"action": "create-pull"}
```

An issue, with a short imperative title and a body that says what happens, where, and how to reproduce it. Add
`"repo": "owner/name"` only when the issue belongs in another repository than this folder's.

```github-app
{"action": "create-issue", "title": "Retry uploads when the token expires", "body": "What happens, where, and how to reproduce it."}
```
