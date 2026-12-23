import ui from "@opencode/ui"
import { spinning } from "./clock"
import { errorMessage } from "../shared/errors"
import type { Check, Conversation, DraftComment, ItemRef, PullAction, PullCommit, PullDetail, ReviewEvent } from "../shared/types"
import { itemKey } from "../shared/types"
import { AGENT_MERGE_LABELS, agentMergeTone, checkGlyph, checkLabel, relativeTime, reviewLabel, reviewStateLabel } from "../shared/format"
import { agentMergeFor, mergePull, sendPrompt, startSession } from "./actions"
import { card, comment, commentBox } from "./comments"
import { checkGroups, pullEntries, talkOnly } from "./conversation"
import { choice, frame, openDialog, status, useProgress, type DialogView } from "./dialogs"
import { filesView } from "./diff"
import { discussion, fail, goToSession, header, itemPage, knownFacts, links, opening } from "./item-page"
import { load, local, services, typed, type Loaded } from "./kit"
import type { PullTab } from "./nav"
import {
  area,
  arrow,
  button,
  count,
  empty,
  fact,
  facts,
  GUTTER,
  icon,
  iconButton,
  icons,
  label,
  loading,
  meaning,
  mono,
  muted,
  problem,
  row,
  rowName,
  scroll,
  spacer,
  tabs,
  text,
  title,
  type Child,
  type Entry,
  type Meaning,
} from "./parts"
import { keep, keptList } from "./remember"
import { checkColor, checkMeaning } from "./sessions"
import { pullTabId, useState } from "./state"
import { incomplete, showing, timeline, type ThreadActions } from "./timeline"

const MERGE_STATE: Record<string, string> = {
  CLEAN: "Ready to merge",
  HAS_HOOKS: "Ready to merge (with hooks)",
  UNSTABLE: "Mergeable, but some checks aren't passing",
  BLOCKED: "Blocked by required reviews or checks",
  BEHIND: "Out of date with the base branch",
  DIRTY: "Merge conflicts",
  DRAFT: "Draft: not ready to merge",
  UNKNOWN: "Checking mergeability…",
}

const REVIEW_MEANING: Record<string, Meaning> = { APPROVED: "success", CHANGES_REQUESTED: "danger" }

/** The mark for a state: passed, failed, running, or something else. */
function stateIcon(state: Meaning, otherwise: IconName): UiNode {
  const mark: Partial<Record<Meaning, IconName>> = { success: "circle-check", danger: "circle-x", warning: "status" }
  return icon(mark[state] ?? otherwise, state === "muted" ? "icon-weak" : meaning(state))
}

function duration(check: Check) {
  if (!check.startedAt || !check.completedAt) return ""
  const seconds = Math.round((Date.parse(check.completedAt) - Date.parse(check.startedAt)) / 1000)
  if (!Number.isFinite(seconds) || seconds < 0) return ""
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

/** "wants to merge 3 commits into main from feature", in the tense the pull request's state calls for. */
function summary(pull: PullDetail): UiRichItem[] {
  const commits = `${pull.commits} commit${pull.commits === 1 ? "" : "s"}`
  const does = pull.state === "MERGED" ? `merged ${commits} into` : pull.state === "CLOSED" ? `wanted to merge ${commits} into` : `wants to merge ${commits} into`
  const from = `${pull.headRepo && pull.headRepo !== pull.repo ? `${pull.headRepo.split("/")[0]}:` : ""}${pull.headRef}`
  return [`${does} `, { text: pull.baseRef, mono: true, color: "text-base" }, " from ", { text: from, mono: true, color: "text-base" }]
}

/** A line comment as this page wrote it down: read back from storage, so checked before it is trusted. */
function isDraft(entry: unknown): entry is DraftComment {
  if (!entry || typeof entry !== "object") return false
  const { path, line, side, body } = entry as Record<string, unknown>
  return typeof path === "string" && typeof line === "number" && (side === "LEFT" || side === "RIGHT") && typeof body === "string"
}

const REVIEW_EVENTS: ReadonlyArray<{ value: ReviewEvent; label: string; hint: string }> = [
  { value: "COMMENT", label: "Comment", hint: "General feedback without explicit approval." },
  { value: "APPROVE", label: "Approve", hint: "Approve merging these changes." },
  { value: "REQUEST_CHANGES", label: "Request changes", hint: "Feedback that must be addressed before merging." },
]

function reviewDialog(view: DialogView, pull: PullDetail, pending: readonly DraftComment[], onDone: () => void): UiNode {
  const state = useState()
  const { System, Toast } = services()
  const own = state.inbox()?.viewer === pull.author
  const [event, setEvent] = choice<ReviewEvent>(view, "event", "COMMENT")
  const progress = useProgress(view)
  const body = `${view.key}body`
  const busy = !!progress.busy()
  const ready = event() === "APPROVE" || !!typed(body).trim() || pending.length > 0

  const submit = async () => {
    if (!ready || progress.busy()) return
    progress.setError(undefined)
    progress.setBusy("Submitting the review…")
    try {
      const result = await state.gh().review({ repo: pull.repo, number: pull.number, event: event(), body: typed(body), comments: [...pending] })
      onDone()
      view.close()
      Toast.Show({
        variant: "success",
        title: event() === "APPROVE" ? "Approved" : event() === "REQUEST_CHANGES" ? "Requested changes" : "Review submitted",
        actions: [{ label: "Open on GitHub", run: () => System.OpenExternal(result.url) }],
      })
    } catch (cause) {
      progress.setError(errorMessage(cause))
    } finally {
      progress.setBusy(undefined)
    }
  }

  return frame({
    title: `Review #${pull.number}`,
    description: pending.length ? `${pending.length} pending line comment${pending.length === 1 ? "" : "s"} will be included.` : pull.title,
    children: [
      area(body, { label: "Summary", placeholder: "Leave a summary (Markdown)", h: 110, onSubmit: () => void submit() }),
      ui.col(
        { gap: 8, w: "full", role: "group", label: "What the review says" },
        REVIEW_EVENTS.map((entry) =>
          ui.radio({
            key: `${view.key}${entry.value}`,
            text: entry.label,
            description: entry.hint,
            checked: event() === entry.value,
            disabled: own && entry.value !== "COMMENT",
            onChange: () => void setEvent(entry.value),
          }),
        ),
      ),
      own && muted("GitHub doesn't let you approve or request changes on your own pull request.", { wrap: true }),
      ...status(progress),
    ],
    footer: [
      button("Cancel", { key: `${view.key}cancel`, variant: "ghost", onPress: view.close }),
      button("Submit review", { key: `${view.key}submit`, variant: "contrast", icon: "review", busy, disabled: !ready, onPress: () => void submit() }),
    ],
  })
}

type Act = (action: PullAction) => Promise<void>

/** Runs an action of a pull request, and says which one is under way. */
function useActing(at: string, act: Act): [() => PullAction | undefined, (action: PullAction) => void] {
  const [busy, setBusy] = local<PullAction | undefined>(`${at}acting`, undefined)
  return [
    busy,
    (action) => {
      setBusy(action)
      void act(action).finally(() => setBusy(undefined))
    },
  ]
}

/** What stands between a pull request and its merge, as GitHub's merge box says it: reviews, checks, and the branch. */
function mergeBox(at: string, pull: PullDetail, onTab: (tab: PullTab) => void, act: Act): UiNode {
  const [busy, run] = useActing(at, act)
  const failing = pull.checkRuns.filter((check) => check.state === "failure").map((check) => check.name)
  const reviewers = pull.reviewers.map((reviewer) => `@${reviewer.login} ${reviewStateLabel(reviewer.state)}`).join(" · ")
  const review = REVIEW_MEANING[pull.reviewDecision ?? ""] ?? "muted"
  const merge: Meaning = pull.mergeStateStatus === "CLEAN" || pull.mergeStateStatus === "HAS_HOOKS" ? "success" : pull.mergeStateStatus === "DIRTY" ? "danger" : "muted"
  const line = (mark: UiNode, what: Child, more: Child, end?: Child) =>
    ui.frame({ direction: "row", gap: 8, px: 10, py: 8, minH: 40, align: "center", w: "full", borderSides: [0, 0, 1, 0], border: "border-weak" }, [
      mark,
      ui.col({ grow: 1, minW: 0, shrink: true }, [what, more]),
      end,
    ])
  return card(
    [
      line(
        stateIcon(review, "review"),
        text(reviewLabel(pull.reviewDecision) || (pull.reviewers.length ? "Reviews" : "No reviews yet")),
        !!reviewers && muted(reviewers, { wrap: true }),
      ),
      line(
        stateIcon(checkMeaning(pull.checks), "dash"),
        ui.row({ key: `${at}to-checks`, role: "link", label: "Show the checks", focusable: true, hoverGroup: true, onPress: () => onTab("checks") }, [
          text(pull.checksSummary.total ? checkLabel(pull.checks, pull.checksSummary) : "No checks", { hoverGroupColor: "text-strong" }),
        ]),
        failing.length > 0 && muted(`Failing: ${failing.slice(0, 3).join(", ")}${failing.length > 3 ? ` and ${failing.length - 3} more` : ""}`, { wrap: true }),
        pull.checksSummary.failed > 0 && button("Fix failing checks", { key: `${at}fix-checks`, icon: icons.agent, onPress: () => void sendPrompt(pull, "fix-checks", pull.link) }),
      ),
      line(
        stateIcon(merge, "branch"),
        text(MERGE_STATE[pull.mergeStateStatus] ?? pull.mergeStateStatus.toLowerCase(), { wrap: true }),
        pull.autoMerge && muted("Auto-merge is on: GitHub merges it when everything passes.", { wrap: true }),
        pull.mergeStateStatus === "BEHIND" && button("Update branch", { key: `${at}update`, busy: busy() === "update-branch", onPress: () => run("update-branch") }),
      ),
      ui.row({ gap: 8, px: 10, py: 10, wrap: true, w: "full" }, [
        pull.isDraft
          ? button("Ready for review", { key: `${at}ready`, variant: "contrast", busy: busy() === "ready", onPress: () => run("ready") })
          : // The one filled button is the thing to do next, and merging is that only once nothing stands in its way.
            button("Merge…", {
              key: `${at}merge`,
              variant: merge === "success" ? "contrast" : "neutral",
              icon: icons.merged,
              onPress: () => mergePull({ repo: pull.repo, number: pull.number }),
            }),
        button("Agent Merge", { key: `${at}agent-merge`, icon: icons.agent, onPress: () => agentMergeFor(pull, pull.link) }),
      ]),
    ],
    { key: `${at}mergebox`, px: 0, py: 0, gap: 0, role: "region", label: "Merge status" },
  )
}

function conversationView(at: string, pull: PullDetail, conversation: Loaded<Conversation>, page: { refresh: () => void; onTab: (tab: PullTab) => void; act: Act }): Child[] {
  const state = useState()
  const open = pull.state === "OPEN"
  const job = state.jobs.get(itemKey(pull)) ?? pull.agentMerge
  const everything = pullEntries(pull, conversation.latest)
  const talk = discussion(at, pull, page.refresh, () => page.act(open ? "close" : "reopen"))
  const actions: ThreadActions = {
    reply: async (thread, body) => {
      try {
        await state.gh().reply({ repo: pull.repo, number: pull.number, commentId: thread.comments[0].id, body })
        page.refresh()
        return true
      } catch (cause) {
        fail("Couldn't reply", cause)
        return false
      }
    },
    resolve: async (thread, resolved) => {
      try {
        await state.gh().resolveThread({ threadId: thread.id, resolve: resolved })
        page.refresh()
      } catch (cause) {
        fail(resolved ? "Couldn't resolve the conversation" : "Couldn't unresolve the conversation", cause)
      }
    },
    ...(open ? { fix: (thread) => void sendPrompt(pull, "fix-thread", pull.link, thread.id) } : {}),
  }
  const running = job?.status === "fixing" || job?.status === "merging"
  const tone = (job && agentMergeTone(job)) ?? "muted"

  return [
    job &&
      card(
        [
          ui.row({ gap: 6, align: "center", w: "full" }, [
            running
              ? spinning(`${at}job`, icons.working, { size: 16, color: tone === "muted" ? "icon-weak" : meaning(tone) })
              : icon(icons.agent, tone === "muted" ? "icon-weak" : meaning(tone)),
            text(`Agent Merge · ${AGENT_MERGE_LABELS[job.status]}`, { color: tone === "muted" ? "text-base" : meaning(tone) }),
            spacer(),
            muted(`updated ${relativeTime(job.updatedAt)}`),
          ]),
          text(job.detail, { wrap: true }),
          muted(
            `${job.attempts}/${job.maxAttempts} agent attempts · ${[
              job.fixChecks && "fixes checks",
              job.addressFeedback && "addresses feedback",
              job.merge && `merges (${job.method})`,
            ]
              .filter(Boolean)
              .join(", ")}`,
            { wrap: true },
          ),
        ],
        { key: `${at}job` },
      ),
    knownFacts([
      pull.reviewers.length > 0 && [
        "Reviewers",
        pull.reviewers.map((reviewer) => fact(`@${reviewer.login} · ${reviewStateLabel(reviewer.state)}`, REVIEW_MEANING[reviewer.state] ?? "muted")),
      ],
      pull.assignees.length > 0 && ["Assignees", [muted(pull.assignees.map((login) => `@${login}`).join(", "), { wrap: true })]],
      pull.labels.length > 0 && ["Labels", pull.labels.map(label)],
      !!pull.link && ["Worktree", [mono(pull.link.branch, { help: pull.link.directory, noWrap: true, fadeOut: true, minW: 0, shrink: true })]],
    ]),
    comment({ key: `${at}description`, repo: pull.repo, author: pull.author, body: pull.body, url: pull.url, note: "opened this pull request" }),
    !!conversation.error && incomplete(at, "pull request", conversation.error, page.refresh),
    everything.length > 0 && showing(at),
    ...timeline(at, pull.repo, state.talk() ? talkOnly(everything) : everything, actions),
    open && mergeBox(at, pull, page.onTab, page.act),
    commentBox(`${at}comment`, {
      submit: "Comment",
      busy: talk.busy() === "comment",
      draft: `gha.draft.comment:${itemKey(pull)}`,
      onSubmit: talk.comment,
      ...(pull.state === "MERGED"
        ? {}
        : {
            aside: {
              busy: talk.busy() === "state",
              label: (hasText) => (open ? (hasText ? "Close with comment" : "Close pull request") : hasText ? "Reopen with comment" : "Reopen pull request"),
              run: talk.toggle,
            },
          }),
    }),
  ]
}

function commitsView(at: string, read: Loaded<{ commits: PullCommit[] }>, onRetry: () => void): Child[] {
  const { System } = services()
  const commits = read.latest?.commits
  return [
    !!read.error && problem(`${at}commits`, "Couldn't load the commits.", errorMessage(read.error), onRetry),
    !commits && !read.error && loading("Loading commits…"),
    commits?.length === 0 && empty("No commits."),
    ...(commits ?? []).map((commit) =>
      row({
        key: `${at}row:${commit.sha}`,
        label: commit.message,
        mark: icon(icons.commit, "icon-weak"),
        onPress: () => System.OpenExternal(commit.url),
        main: [
          rowName(`${at}row:${commit.sha}`, commit.message),
          facts([mono(commit.sha.slice(0, 7)), fact(commit.author), fact(relativeTime(commit.date)), commit.verified && fact("Verified", "success")]),
        ],
      }),
    ),
  ]
}

function checksView(at: string, pull: PullDetail, act: Act): Child[] {
  const { System } = services()
  const [busy, run] = useActing(at, act)
  const groups = checkGroups(pull.checkRuns)
  // A group the reader opened or folded stays as they left it; the others follow what the checks say.
  const [chosen, setChosen] = local<Record<string, boolean>>(`${at}checks`, {})
  return [
    ui.row({ px: GUTTER, h: 44, gap: 8, align: "center", w: "full", shrink: false }, [
      muted(`${checkGlyph(pull.checks)} ${checkLabel(pull.checks, pull.checksSummary)}`, { color: checkColor(pull.checks) }),
      spacer(),
      ...(pull.checksSummary.failed > 0 && pull.state === "OPEN"
        ? [
            button("Re-run failed", { key: `${at}rerun`, variant: "ghost", icon: "refresh", busy: busy() === "rerun-failed", onPress: () => run("rerun-failed") }),
            button("Fix with the agent", { key: `${at}fix`, icon: icons.agent, onPress: () => void sendPrompt(pull, "fix-checks", pull.link) }),
          ]
        : []),
    ]),
    !groups.length && empty("No checks reported for the latest commit."),
    ...groups.flatMap((group): Child[] => {
      const open = chosen()[group.id] ?? group.open
      return [
        ui.row(
          {
            key: `${at}group:${group.id}`,
            px: GUTTER,
            h: 32,
            gap: 6,
            align: "center",
            w: "full",
            shrink: false,
            role: "button",
            label: `${open ? "Fold" : "Show"} ${group.label}`,
            focusable: true,
            hoverGroup: true,
            onPress: () => void setChosen((all) => ({ ...all, [group.id]: !open })),
          },
          [ui.box({ w: 16, center: true }, [arrow(`${at}group:${group.id}`, open)]), muted(group.label, { hoverGroupColor: "text-strong" }), count(group.checks.length)],
        ),
        ...(open ? group.checks : []).map((check, index) => {
          const { url } = check
          return row({
            key: `${at}check:${group.id}:${index}`,
            label: check.name,
            mark: stateIcon(checkMeaning(check.state), "dash"),
            main: [
              rowName(`${at}check:${group.id}:${index}`, check.name),
              facts([
                !!check.workflow && fact(check.workflow),
                fact(check.conclusion?.toLowerCase() ?? check.status.toLowerCase().replace("_", " ")),
                !!duration(check) && fact(duration(check)),
              ]),
            ],
            end: url ? [iconButton("square-arrow-top-right", "Open details", { key: `${at}check:${group.id}:${index}:open`, onPress: () => System.OpenExternal(url) })] : [],
          })
        }),
      ]
    }),
  ]
}

/** A pull request's page, laid out as on GitHub: Conversation, Commits, Checks and Files changed. */
export function pullPage(ref: ItemRef, tab: PullTab, onTab: (tab: PullTab) => void, popOut?: () => void): UiNode {
  const state = useState()
  const { Toast } = services()
  const item: ItemRef = { repo: ref.repo, number: ref.number }
  const { at, read, version, refresh } = itemPage("pull", item, pullTabId(item), () => state.gh().pull(item))
  const on = (wanted: PullTab) => (tab === wanted ? version : undefined)
  const conversation = load(`${at}conversation`, on("conversation"), () => state.gh().conversation({ ...item, kind: "pull" }))
  const commits = load(`${at}commits`, on("commits"), () => state.gh().pullCommits(item))
  const files = load(`${at}files`, on("files"), () => state.gh().pullFiles(item))

  // Line comments waiting for a review are kept until OpenCode closes, so setting the panel up again does not lose them.
  const drafts = `gha.draft.review:${itemKey(item)}`
  const [pending, hold] = local<DraftComment[]>(`${at}pending`, () => keptList(drafts, isDraft))
  const setPending = (list: DraftComment[]) => {
    hold(list)
    keep(drafts, list.length ? JSON.stringify(list) : undefined)
  }

  const value = read.latest
  if (!value) return opening(at, item, read.error, refresh)

  const open = value.state === "OPEN"
  const start = (intent?: "review") => startSession({ ...item, title: value.title, kind: "pull" }, intent)
  const review = () =>
    openDialog("form", (view) =>
      reviewDialog(view, value, pending(), () => {
        setPending([])
        refresh()
      }),
    )
  const act: Act = async (action) => {
    try {
      const { message } = await state.gh().pullAction({ ...item, action })
      Toast.Show({ variant: "success", title: message })
      refresh()
    } catch (cause) {
      fail("That didn't work", cause)
    }
  }
  const menu = (): Entry[] => {
    const feedback = value.threads.some((thread) => !thread.isResolved) || value.reviewDecision === "CHANGES_REQUESTED"
    const more: Entry[] = open
      ? [
          { label: "Review it with the agent", icon: "review", run: () => start("review") },
          ...(feedback ? [{ label: "Address the feedback with the agent", icon: "comment" as const, run: () => void sendPrompt(value, "address-feedback", value.link) }] : []),
          "separator",
          value.isDraft
            ? { label: "Mark as ready for review", icon: "check", run: () => void act("ready") }
            : { label: "Convert to draft", icon: "edit", run: () => void act("draft") },
          { label: "Update the branch from the base", icon: "branch", run: () => void act("update-branch") },
          { label: "Request a review from Copilot", icon: "eye", run: () => void act("copilot-review") },
          "separator",
        ]
      : []
    return [...more, ...links(value.url, popOut)]
  }

  const waiting = pending()
  const body = () =>
    tab === "conversation"
      ? conversationView(at, value, conversation, { refresh, onTab, act })
      : tab === "commits"
        ? commitsView(at, commits, refresh)
        : tab === "checks"
          ? checksView(at, value, act)
          : filesView({
              at,
              repo: value.repo,
              files,
              pending: waiting,
              onAdd: (draft) => setPending([...pending(), draft]),
              onRemove: (draft) => setPending(pending().filter((entry) => entry !== draft)),
              onRetry: refresh,
              url: `${value.url}/files`,
            })

  return ui.col({ key: at, w: "full", grow: 1, minH: 0 }, [
    header({
      at,
      item: value,
      busy: read.loading,
      refresh,
      menu,
      did: summary(value),
      more: [{ text: " · " }, { text: `+${value.additions}`, color: "status-success" }, { text: ` −${value.deletions}`, color: "status-danger" }],
      actions: [
        open && button("Review", { key: `${at}review`, variant: waiting.length ? "neutral" : "contrast", icon: "review", onPress: review }),
        goToSession(at, value.link?.sessionID) || (open && button("New session", { key: `${at}start`, icon: "new-session", onPress: () => start() })),
      ],
    }),
    tabs(
      `${at}tabs`,
      tab,
      [
        { id: "conversation", label: "Conversation", badge: value.timeline.length || "" },
        { id: "commits", label: "Commits", badge: value.commits },
        {
          id: "checks",
          label: "Checks",
          badge: value.checksSummary.total ? `${checkGlyph(value.checks)} ${value.checksSummary.passed}/${value.checksSummary.total}` : "",
          tone: checkMeaning(value.checks),
        },
        { id: "files", label: "Files changed", badge: value.changedFiles },
      ],
      onTab,
    ),
    scroll(`${at}${tab}:scroll`, body, tab === "conversation" ? { px: GUTTER, py: 14, gap: 12 } : {}),
    open &&
      (tab === "files" || waiting.length > 0) &&
      ui.frame({ direction: "row", px: GUTTER, h: 44, gap: 8, align: "center", w: "full", shrink: false, borderSides: [1, 0, 0, 0], border: "border-weak" }, [
        waiting.length ? muted(`${waiting.length} pending comment${waiting.length === 1 ? "" : "s"}`, { color: "text-base" }) : muted("Hover a diff line and click + to comment."),
        waiting.length > 0 && button("Discard", { key: `${at}discard`, variant: "ghost", onPress: () => setPending([]) }),
        spacer(),
        // Until there are comments to send, Review at the top of the page is the one to press.
        waiting.length > 0 && button(`Review (${waiting.length})`, { key: `${at}send`, variant: "contrast", icon: "review", onPress: review }),
      ]),
  ])
}
