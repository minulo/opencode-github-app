# Security policy

This plugin acts on GitHub as you: it uses your `gh` login to read repositories, comment, review, open issues and pull
requests, and merge. If you find a way that can be turned against the person using it, please tell us privately first.

## Report a vulnerability

Use **[Report a vulnerability](https://github.com/minulo/opencode-github-app/security/advisories/new)** on the
repository's Security tab. Only the maintainers see the report, and the fix and the advisory are prepared with you
there.

Please don't open a public issue, discussion or pull request about a vulnerability before a fix is released.

A useful report has:

- what an attacker can do, and what they need first: a repository, issue, pull request or comment you open in the
  panel, a position on the network, a local account;
- steps or a proof of concept;
- the plugin version, your OpenCode version, whether you use the desktop app or the terminal UI, and `gh --version`.

You'll hear back within a week. When the fix ships, the advisory credits you, unless you'd rather stay anonymous.

## Supported versions

Only the latest version on npm gets security fixes. If you run the plugin from a clone, follow `main`.

## In scope

- Content from GitHub (titles, descriptions, comments, reviews, file names, CI output) that the panel shows as anything
  other than text, or that makes the plugin run a command or call GitHub in a way you didn't ask for.
- Your GitHub token, or anything `gh` gives the plugin, leaving your machine or becoming readable by other apps.
- The plugin acting on GitHub (commenting, reviewing, merging, creating issues or pull requests) without you
  confirming it.
- Instructions the plugin gives agents, such as its skills, leading an agent to act beyond what you asked.
- This repository's release workflow and the package it publishes to npm.

## Out of scope

- GitHub, the GitHub CLI and OpenCode themselves: report those to GitHub or to OpenCode's maintainers.
- What an agent does with a model you chose, when the plugin didn't direct it.
