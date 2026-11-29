import type { IssueDetail, PullDetail, ReviewThread, TimelineEntry } from "../shared/types"

function clip(text: string, max: number) {
  const trimmed = text.replace(/\r\n?/g, "\n").trim()
  return trimmed.length > max ? `${trimmed.slice(0, max)}\n…(truncated)` : trimmed
}

function quote(text: string, max = 1_500) {
  return clip(text, max)
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")
}

function discussion(timeline: readonly TimelineEntry[], limit = 12) {
  const entries = timeline.filter((entry) => entry.body.trim()).slice(-limit)
  if (!entries.length) return ""
  return entries
    .map((entry) => {
      const state = entry.state && entry.state !== "COMMENTED" ? ` (${entry.state.toLowerCase().replace("_", " ")})` : ""
      return `**@${entry.author}**${state}, ${entry.createdAt.slice(0, 10)}:\n${quote(entry.body)}`
    })
    .join("\n\n")
}

export function openThreads(pull: PullDetail) {
  return pull.threads.filter((thread) => !thread.isResolved && thread.comments.length > 0)
}

function threadList(threads: readonly ReviewThread[]) {
  return threads
    .map((thread) => {
      const location = `\`${thread.path}${thread.line ? `:${thread.line}` : ""}\`${thread.isOutdated ? " (outdated)" : ""}`
      const comments = thread.comments.map((comment) => `**@${comment.author}**:\n${quote(comment.body, 1_200)}`).join("\n\n")
      return `- ${location}\n\n${comments
        .split("\n")
        .map((line) => `  ${line}`)
        .join("\n")}`
    })
    .join("\n\n")
}

function checkList(pull: PullDetail) {
  const failing = pull.checkRuns.filter((check) => check.state === "failure")
  if (!failing.length) return ""
  return failing
    .map((check) => `- ✗ ${check.workflow ? `${check.workflow} / ` : ""}${check.name}${check.url ? ` — ${check.url}` : ""}`)
    .join("\n")
}

export function issuePrompt(issue: IssueDetail, workspace: { branch: string; base: string }) {
  const sections = [
    `Work on GitHub issue ${issue.repo}#${issue.number}: ${issue.title}`,
    issue.url,
    `You're in a dedicated git worktree on the new branch \`${workspace.branch}\`, created from \`${workspace.base}\`.`,
    `## Issue\n\n${clip(issue.body || "(no description)", 8_000)}`,
  ]
  if (issue.labels.length) sections.push(`Labels: ${issue.labels.map((label) => label.name).join(", ")}`)
  const comments = discussion(issue.timeline)
  if (comments) sections.push(`## Discussion\n\n${comments}`)
  sections.push(
    [
      "## What to do",
      "1. Investigate the relevant code and confirm the problem or requirement before changing anything.",
      "2. Implement the change, with tests where the project has them, and run the relevant checks.",
      `3. Commit on \`${workspace.branch}\` with clear messages that reference #${issue.number}.`,
      "4. Finish with a short summary of what changed and anything that needs a human decision.",
      "Don't push or open the pull request: I'll review the diff and open it from OpenCode.",
    ].join("\n"),
  )
  return sections.join("\n\n")
}

export function pullWorkPrompt(pull: PullDetail, workspace: { branch: string; push: string }) {
  const sections = [
    `Continue work on pull request ${pull.repo}#${pull.number}: ${pull.title}`,
    pull.url,
    `The pull request branch \`${pull.headRef}\` (into \`${pull.baseRef}\`) is checked out in this worktree as \`${workspace.branch}\`.`,
    `## Description\n\n${clip(pull.body || "(no description)", 6_000)}`,
  ]
  const threads = openThreads(pull)
  if (threads.length) sections.push(`## Unresolved review comments\n\n${clip(threadList(threads), 10_000)}`)
  const comments = discussion(pull.timeline, 8)
  if (comments) sections.push(`## Conversation\n\n${comments}`)
  const checks = checkList(pull)
  if (checks) sections.push(`## Failing checks\n\n${checks}`)
  sections.push(
    [
      "## What to do",
      threads.length || checks
        ? "Address the unresolved review comments and failing checks above. Read the relevant code first, then make focused changes."
        : "Get familiar with the change, then wait for my instructions. Summarize the pull request's current state in a few lines.",
      `Commit your changes and push them to update the pull request with \`${workspace.push}\`.`,
    ].join("\n"),
  )
  return sections.join("\n\n")
}

export function pullReviewPrompt(pull: PullDetail) {
  return [
    `Review pull request ${pull.repo}#${pull.number}: ${pull.title} (by @${pull.author})`,
    pull.url,
    `The pull request branch is checked out in this worktree. Its changes are \`git diff origin/${pull.baseRef}...HEAD\` (${pull.changedFiles} files, +${pull.additions} −${pull.deletions}).`,
    `## Description\n\n${clip(pull.body || "(no description)", 6_000)}`,
    [
      "## What to do",
      "Review the change as a senior engineer. Don't modify any files.",
      "- Look for bugs, incorrect edge cases, security problems, missing tests, and unclear code.",
      "- Check that the change does what the description says, and nothing it shouldn't.",
      "- Run the tests or linters if that helps you confirm a finding.",
      "Report findings grouped by severity (blocking, should fix, nit), each with `path:line` and a suggested fix. End with an overall verdict: approve, approve with nits, or request changes.",
    ].join("\n"),
  ].join("\n\n")
}

export function fixChecksPrompt(pull: PullDetail, logs: string, push: string) {
  const checks = checkList(pull)
  return [
    `CI is failing on pull request ${pull.repo}#${pull.number} (${pull.title}).`,
    checks ? `## Failing checks\n\n${checks}` : "",
    logs ? `## Failed logs\n\n${logs}` : "I couldn't download the logs: open the check links above if you need them.",
    [
      "## What to do",
      "1. Find the root cause of each failure. Don't silence or skip tests to make them pass.",
      "2. Fix it and run the failing check locally if you can.",
      `3. Commit and push with \`${push}\`.`,
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n")
}

export function conflictPrompt(pull: PullDetail, remote: string, push: string) {
  return [
    `Pull request ${pull.repo}#${pull.number} (${pull.title}) has merge conflicts with \`${pull.baseRef}\`.`,
    [
      "## What to do",
      `1. Run \`git fetch ${remote}\` and merge \`${remote}/${pull.baseRef}\` into this branch.`,
      "2. Resolve every conflict, keeping the intent of both sides, then run the tests.",
      `3. Commit the merge and push with \`${push}\`.`,
    ].join("\n"),
  ].join("\n\n")
}

export function feedbackPrompt(pull: PullDetail, threads: readonly ReviewThread[], reviews: readonly TimelineEntry[], push: string) {
  const sections = [`Reviewers left feedback on pull request ${pull.repo}#${pull.number} (${pull.title}).`]
  if (reviews.length) sections.push(`## Reviews\n\n${discussion(reviews, reviews.length)}`)
  if (threads.length) sections.push(`## Review comments\n\n${clip(threadList(threads), 12_000)}`)
  sections.push(
    [
      "## What to do",
      "1. Address each comment with a focused change. If you disagree with one, don't change the code: explain why in your summary.",
      "2. Run the relevant tests.",
      `3. Commit and push with \`${push}\`.`,
      "4. Summarize how you addressed each comment so I can reply to the reviewers.",
    ].join("\n"),
  )
  return sections.join("\n\n")
}

export const AUTOPILOT_SYSTEM = [
  "You are working in Autopilot mode, started from GitHub work in OpenCode.",
  "Work autonomously until the task is complete. Don't stop to ask questions: when something is ambiguous, choose the most reasonable option, note the assumption, and continue.",
  "Verify your work by running the project's tests, linters, or build before you finish.",
  "Commit your changes with clear messages. Push only when the task asks you to.",
  "Finish with a concise summary: what changed, how you verified it, and any assumptions.",
].join("\n")
