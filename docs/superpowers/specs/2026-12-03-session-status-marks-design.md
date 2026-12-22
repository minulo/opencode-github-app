# Session rows that say what is going on

Written on 2026-12-03. The request was to find out why a session with a shell running shows no running mark, and to
make the marks say more clearly what is going on, with the choice of states left to the builder. Every choice below is
the builder's call.

## Why

A session row showed a hollow circle, the mark for idle, while a shell the agent had started was still running and
OpenCode's own pill above the composer said "1 shell". The other marks were hard to read too: a session that had
finished and one that had never run looked the same, a stopped run looked like a finished one, and a pull request's
chip said `#1266 ✗` without saying what had failed.

## What was wrong

A row was "working" only while the agent's run was going: the app's synced data reports `running` between
`session.execution.started` and the event that ends the run, and the server compares the session's `busy` and `idle`
times. When an agent leaves a shell or a subagent running and ends its turn, OpenCode ends the run and calls the
session idle. The work goes on as a background job (`data.job.list(sessionID)` in the synced data, and
`background` on the session on screen), which the panel never read.

## Goals

- A session with background work running shows that it is running, and says what is running.
- Every state has its own shape, so no two states differ by colour alone, and a row says its state in words unless
  nothing needs saying.
- A pull request's chip says its state in words: merged, closed, draft, or how its checks stand.

## Non-goals and anti-goals

- The mark on the left stays "what the agent is doing" and the chip stays "the branch's pull request". One mark that
  mixed the two could not say whether a tick meant the agent had finished or the checks had passed.
- No new request to GitHub. Review decisions (approved, changes requested) are not in the chip.
- Motion is only for what is happening now or waiting for you. Everything else is still.

## Approaches considered

1. **Read the background jobs the app already has (chosen).** `data.job.list` is live, covers every session, and is
   what OpenCode's own pill counts. For the session on screen the host's `background` list is used when it has
   entries, so the row and the pill cannot disagree. Jobs that started before the app connected reach it only when
   asked for, so the panel asks once for each listed session.
2. **Track background work in the server part** from the `experimental.idle` hook, which lists it. The server would
   know it without the desktop app, but only as of the last time the session went idle: a job that is cancelled does
   not wake the session, so the row could say "running" for good.
3. **Count any running shell tied to the session** (`data.shell.listBySession`). It misses subagents and other jobs,
   and the app does not re-read shells after a reconnect, so a missed exit would leave a row running.

## Decisions

States, most urgent first. The sentence is the mark's name on hover and for screen readers; the words show in the row.

| State | Mark | Sentence | Words in the row |
| --- | --- | --- | --- |
| approval | amber disc with `!`, a slow ripple | Needs your approval | Needs approval |
| question | blue disc with `?`, a slow ripple | Asked you a question | Asked a question |
| working | neutral arc, spinning | Working | Working |
| background | neutral ring around a dot that pulses | Running 1 shell in the background | 1 shell running |
| failed | red disc with `×` | Failed | Failed |
| stopped | grey ring around a square | Stopped before it finished | Stopped |
| unread | green disc with `✓` | Finished while you were away | Done |
| done | grey `✓` | Finished | none |
| idle | grey ring | Idle | none |

- `background` comes after `working`: while the agent itself is running, that is the news. It comes before `failed`
  and the rest, which describe a run that is over.
- `stopped` is a run that was interrupted, by you or by the app closing. Like `failed`, it shows until the next run.
- `done` is a run that succeeded and that you have seen. A session with no recorded outcome stays `idle`.
- Background work is named by kind: shells, subagents, and "tasks" for the rest (image, video and code mode jobs).
  One kind reads "2 shells running"; several read "3 tasks running" in the row and are spelled out in the sentence.
- A row has up to three lines. The mark sits beside the title. Under the title, one line holds the state in words,
  the branch and the time; it never wraps, and the branch's name is what gives way in a narrow list, with its full
  name on hover. The chip moves from the row's right edge to a line of its own under that, with the links between
  chats and sessions, where it has room for words: `#9 Merged`, `#4 Closed`, `#5 Draft`, `#7 ✗ Checks failing`,
  `#8 ● Checks running` with the dot pulsing, `#3 ✓ Checks passed`, `#1 Open`. A row with no pull request and no
  links has no third line, so rows are as tall as they were.
- With "reduce motion" on, nothing moves: the arc is a full ring and the dots and ripples are still.
- The agent tool that lists sessions names the new states it can see from the server: stopped and finished.

## Left to the builder

Sizes, timings and exact colours of the marks, and how the words wrap in a narrow list.
