# Contributing

Thanks for helping. This page is everything you need to go from a fresh clone to a merged pull request.

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). Found a vulnerability? Report it privately, as
[SECURITY.md](SECURITY.md) describes, not in an issue. Bugs and ideas go through the issue forms, and every pull request
starts from a short template.

## Set up (once)

You need [Node.js](https://nodejs.org) 22.12 or later, OpenCode 2.6.4 or later, and the
[GitHub CLI](https://cli.github.com) signed in with `gh auth login`.

```bash
git clone https://github.com/minulo/opencode-github-app.git
cd opencode-github-app
npm run setup
```

`npm run setup` installs the dependencies, builds the desktop panel, and prints the one line to add to your global
OpenCode config, with this folder's path already filled in. Paste it, and OpenCode loads the plugin.

## Work on it

```bash
npm run dev
```

That rebuilds the desktop panel whenever a file changes. To see it, press **Reload** beside the plugin in **Settings →
Extensions → Plugins**; an app started with `--plugin-hot` reloads it by itself. OpenCode reloads the server part (`src/index.ts` and what it imports) by itself when you save. If it ever stops reloading, the
[README](README.md#install) says why and how to get it going again.

The [README's layout section](README.md#layout) shows where things live. In short: `src/server/` talks to `gh` and
`git`, `src/gui/` is the desktop panel, `src/tui/` is the terminal UI, and `test/` holds the tests.

The desktop panel is plain TypeScript that OpenCode runs in an engine of its own. It has no page, no CSS and no timers of
the browser: it returns `ui.*` elements, and waits with `task.delay`. OpenCode's
[guide to writing a plugin](https://github.com/anomalyco/opencode/blob/dev/packages/desktop/crates/opencode-plugin-spec/docs/writing-a-plugin.md)
says what there is. An element with a property OpenCode doesn't know stops the panel from drawing, and the type check
finds those.

## Check your change

```bash
npm run check
```

This runs what CI runs: the docs lint, the type check, the tests and the build. Each one also runs alone:

| Command | What it checks |
| --- | --- |
| `npm run lint:docs` | Markdown files, with markdownlint. `npx markdownlint-cli2 --fix` repairs most findings. |
| `npm run typecheck` | Types, with the TypeScript compiler. |
| `npm test` | The plugin's logic and its desktop views, with Vitest. No running OpenCode is needed. |
| `npm run build` | That the desktop panel still builds. |

A change in behaviour comes with a test. Tests for logic are `test/*.test.ts`; tests for the
desktop panel are `test/panel/*.test.ts` and run it, built as it is shipped, in a stand-in for OpenCode
(`test/panel/host.ts`). The stand-in draws nothing, so look at a visible change in the app too.

## Open a pull request

1. Create a branch from `main`. Nothing is pushed to `main` directly.
2. Commit with a short prefix that says what kind of change it is: `feat:`, `fix:`, `docs:`, `test:` or `chore:`.
3. Push the branch and open a pull request against `main`.
4. Wait for the `ci` check. A pull request can be merged once it is green.

What `ci` runs depends on what you changed:

| Your pull request changes | CI runs |
| --- | --- |
| Only docs: Markdown files, `LICENSE`, or anything under `docs/` | The docs lint |
| Anything else | The docs lint, the type check, the tests and the build |

## Release a version

1. In a pull request, set the new `version` in `package.json` and `gui/plugin.toml`, and add its notes at the top of
   [CHANGELOG.md](CHANGELOG.md). Merge it once `ci` is green.
2. Create a GitHub release from `main` with the tag `v` plus that version, such as `v0.2.0`, and the changelog's notes.
3. The `release` workflow checks that the tag matches `package.json`, runs `npm run check`, attaches the npm
   package to the release, and publishes the package to npm, or stages it there.
4. If the workflow's summary says the package was staged, approve it: on npmjs.com under **Staged Packages** in your
   account's settings, or with `npm stage approve <stage-id>` after `npm stage list` gives you the id. npm asks for
   two-factor authentication, and the version is public as soon as it is approved.

What the workflow can do depends on what npm trusts it with, which `scripts/publish.mjs` finds out by trying:

| On npmjs.com and in the repository | What a release does |
| --- | --- |
| A trusted publisher for `release.yml` that may publish, and the repository variable `NPM_TRUSTED_PUBLISHING` set to `true` | Publishes. Nothing is left to do. |
| A trusted publisher that may only stage, which is what npm sets up unless you also allow `npm publish`, or an access token in the repository secret `NPM_TOKEN` that can't skip two-factor authentication | Stages the package. You approve it. |
| Neither | Everything but npm, and its summary says so. |

Set up a trusted publisher in the package's settings on npmjs.com, under **Trusted Publisher**: GitHub Actions, the
user `minulo`, the repository `opencode-github-app` and the workflow file `release.yml`. A release made before the
workflow could publish is published by running the workflow from the Actions tab with the release's tag; that works
for releases from 0.3.0 on, which carry `scripts/publish.mjs`.

npm doesn't check a trusted publisher when you save it: a mismatch shows only when a release tries to publish, as
"need auth". When that happens, the run's summary has what npm answered to the workflow's identity.

## Trying things against GitHub

Parts of this plugin change things on GitHub: they comment, review, open issues and pull requests, and merge. Try
those against a repository you can throw away, not against a project other people depend on.

## Licence

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
