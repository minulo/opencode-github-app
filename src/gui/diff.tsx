import { createMemo, createSignal, For, Show } from "solid-js"
import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import type { DraftComment, PullFile, PullFiles, ReviewComment } from "../shared/types"
import { commentAnchor, parsePatch, relativeTime, type DiffLine } from "../shared/format"
import type { definition } from "./definition"
import { keep, kept } from "./remember"

const STATUS: Record<string, { letter: string; tone: string }> = {
  added: { letter: "A", tone: "add" },
  removed: { letter: "D", tone: "del" },
  modified: { letter: "M", tone: "mod" },
  renamed: { letter: "R", tone: "mod" },
  copied: { letter: "C", tone: "mod" },
  changed: { letter: "M", tone: "mod" },
}

const anchorKey = (side: "LEFT" | "RIGHT", line: number) => `${side}:${line}`

export function CommentCard(props: { author: string; body: string; time?: string; url?: string; pending?: boolean; onRemove?: () => void }) {
  const ctx = usePlugin<typeof definition>()
  return (
    <div class={`gha-comment ${props.pending ? "gha-comment-pending" : ""}`}>
      <div class="gha-comment-header">
        <strong>@{props.author}</strong>
        <Show when={props.pending}>
          <span class="gha-chip">Pending</span>
        </Show>
        <Show when={props.time}>
          <span class="gha-muted">{relativeTime(props.time)}</span>
        </Show>
        <span class="gha-spacer" />
        <Show when={props.url}>
          <ctx.ui.IconButton icon="square-arrow-top-right" label="Open on GitHub" variant="ghost" size="small" onClick={() => ctx.system.openExternal(props.url!)} />
        </Show>
        <Show when={props.onRemove}>
          <ctx.ui.IconButton icon="trash" label="Remove" variant="ghost" size="small" onClick={() => props.onRemove!()} />
        </Show>
      </div>
      <div class="gha-markdown">
        <ctx.ui.Markdown text={props.body} />
      </div>
    </div>
  )
}

/** A second thing the text of an editor can go to, such as closing the issue with it. It also runs with no text. */
export type EditorAside = { label: (hasText: boolean) => string; run: (body: string) => unknown; busy?: boolean }

export function CommentEditor(props: {
  placeholder?: string
  submit: string
  /** Sends the text. Answering `false`, now or later, says it was not sent, and the text stays in the box. */
  onSubmit: (body: string) => unknown
  onCancel?: () => void
  busy?: boolean
  aside?: EditorAside
  /** A name for what is being written here. With one, the text is still in the box when the panel is set up again. */
  draft?: string
}) {
  const ctx = usePlugin<typeof definition>()
  const [body, write] = createSignal(props.draft ? (kept(props.draft) ?? "") : "")
  const setBody = (text: string) => {
    write(text)
    if (props.draft) keep(props.draft, text)
  }
  /** The box empties once the text has gone, and only if nothing else was typed while it went. */
  const send = async (go: (text: string) => unknown, text: string) => {
    const typed = body()
    if ((await go(text)) !== false && body() === typed) setBody("")
  }
  const submit = () => {
    if (!body().trim()) return
    void send(props.onSubmit, body())
  }
  const aside = () => void send(props.aside!.run, body().trim())
  return (
    <div class="gha-editor">
      <textarea
        class="gha-textarea"
        placeholder={props.placeholder ?? "Leave a comment (Markdown)"}
        value={body()}
        ref={(element) => queueMicrotask(() => props.onCancel && element.focus())}
        onInput={(event) => setBody(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit()
          if (event.key === "Escape" && props.onCancel) props.onCancel()
        }}
      />
      <div class="gha-editor-actions">
        <span class="gha-muted">Ctrl+Enter or ⌘↵ to submit</span>
        <span class="gha-spacer" />
        <Show when={props.onCancel}>
          <ctx.ui.Button variant="ghost" size="small" onClick={() => props.onCancel!()}>
            Cancel
          </ctx.ui.Button>
        </Show>
        <Show when={props.aside}>
          {(value) => (
            <ctx.ui.Button size="small" busy={value().busy} onClick={aside}>
              {value().label(!!body().trim())}
            </ctx.ui.Button>
          )}
        </Show>
        <ctx.ui.Button variant="contrast" size="small" busy={props.busy} disabled={!body().trim()} onClick={submit}>
          {props.submit}
        </ctx.ui.Button>
      </div>
    </div>
  )
}

function FileDiff(props: {
  file: PullFile
  comments: readonly ReviewComment[]
  pending: readonly DraftComment[]
  open: boolean
  onToggle: () => void
  onAdd: (comment: DraftComment) => void
  onRemove: (comment: DraftComment) => void
  session?: MountedSession
  url: string
}) {
  const ctx = usePlugin<typeof definition>()
  const [editing, setEditing] = createSignal<string>()
  const [forced, setForced] = createSignal(false)
  const lines = createMemo(() => parsePatch(props.file.patch))
  const tooLarge = () => lines().length > 1_500 && !forced()
  const byAnchor = createMemo(() => {
    const map = new Map<string, ReviewComment[]>()
    for (const comment of props.comments) {
      if (comment.line === null) continue
      const key = anchorKey(comment.side, comment.line)
      map.set(key, [...(map.get(key) ?? []), comment])
    }
    return map
  })
  const anchored = createMemo(() => {
    const keys = new Set<string>()
    for (const line of lines()) {
      const anchor = commentAnchor(line)
      if (anchor) keys.add(anchorKey(anchor.side, anchor.line))
    }
    return keys
  })
  const loose = () => props.comments.filter((comment) => comment.line === null || !anchored().has(anchorKey(comment.side, comment.line)))
  const status = () => STATUS[props.file.status] ?? { letter: "M", tone: "mod" }
  const count = () => props.comments.length + props.pending.length

  const commentsAt = (line: DiffLine) => {
    const anchor = commentAnchor(line)
    return anchor ? (byAnchor().get(anchorKey(anchor.side, anchor.line)) ?? []) : []
  }
  const pendingAt = (line: DiffLine) => {
    const anchor = commentAnchor(line)
    return anchor ? props.pending.filter((draft) => draft.side === anchor.side && draft.line === anchor.line) : []
  }

  return (
    <div class="gha-file">
      <div class="gha-file-header" role="button" tabIndex={0} onClick={() => props.onToggle()}>
        <ctx.ui.Icon name={props.open ? "chevron-down" : "chevron-right"} size="small" />
        <span class={`gha-file-status gha-file-${status().tone}`}>{status().letter}</span>
        <span class="gha-file-path" title={props.file.path}>
          <Show when={props.file.previousPath}>
            <span class="gha-muted">{props.file.previousPath} → </span>
          </Show>
          {props.file.path}
        </span>
        <span class="gha-spacer" />
        <Show when={count() > 0}>
          <span class="gha-chip">
            <ctx.ui.Icon name="comment" size="small" /> {count()}
          </span>
        </Show>
        <span class="gha-add">+{props.file.additions}</span>
        <span class="gha-del">−{props.file.deletions}</span>
        <span onClick={(event) => event.stopPropagation()}>
          <Show when={props.session && props.file.status !== "removed"}>
            <ctx.ui.Tooltip value="Open the file">
              <ctx.ui.IconButton
                icon="open-file"
                label="Open the file"
                variant="ghost"
                size="small"
                onClick={() => ctx.links.open({ href: props.file.path, session: props.session, exact: true })}
              />
            </ctx.ui.Tooltip>
          </Show>
        </span>
      </div>
      <Show when={props.open}>
        <Show
          when={props.file.patch}
          fallback={
            <div class="gha-empty">
              No diff to show (binary or too large).{" "}
              <a href={props.url} onClick={(event) => (event.preventDefault(), ctx.system.openExternal(props.url))}>
                View on GitHub
              </a>
            </div>
          }
        >
          <Show
            when={!tooLarge()}
            fallback={
              <div class="gha-empty">
                {lines().length} lines changed.{" "}
                <ctx.ui.Button size="small" onClick={() => setForced(true)}>
                  Load diff
                </ctx.ui.Button>
              </div>
            }
          >
            <div class="gha-diff" style={{ "font-family": ctx.appearance.font("mono") }}>
              <For each={lines()}>
                {(line) => {
                  const anchor = commentAnchor(line)
                  const key = anchor ? anchorKey(anchor.side, anchor.line) : undefined
                  return (
                    <>
                      <div class={`gha-diff-line gha-diff-${line.type}`}>
                        <span class="gha-ln">{line.oldLine ?? ""}</span>
                        <span class="gha-ln">{line.newLine ?? ""}</span>
                        <span class="gha-diff-gutter">
                          <Show when={anchor}>
                            <button class="gha-diff-comment" title="Comment on this line" onClick={() => setEditing(key)}>
                              +
                            </button>
                          </Show>
                        </span>
                        <span class="gha-diff-code">
                          {line.type === "add" ? "+" : line.type === "del" ? "-" : line.type === "context" ? " " : ""}
                          {line.text}
                        </span>
                      </div>
                      <Show when={commentsAt(line).length || pendingAt(line).length || editing() === key}>
                        <div class="gha-diff-thread" style={{ "font-family": "var(--v2-font-family-sans, inherit)" }}>
                          <For each={commentsAt(line)}>
                            {(comment) => <CommentCard author={comment.author} body={comment.body} time={comment.createdAt} url={comment.url} />}
                          </For>
                          <For each={pendingAt(line)}>
                            {(draft) => <CommentCard author="you" body={draft.body} pending onRemove={() => props.onRemove(draft)} />}
                          </For>
                          <Show when={editing() === key && anchor}>
                            <CommentEditor
                              submit="Add to review"
                              placeholder="Comment on this line (Markdown)"
                              onCancel={() => setEditing(undefined)}
                              onSubmit={(body) => {
                                props.onAdd({ path: props.file.path, side: anchor!.side, line: anchor!.line, body })
                                setEditing(undefined)
                              }}
                            />
                          </Show>
                        </div>
                      </Show>
                    </>
                  )
                }}
              </For>
            </div>
          </Show>
        </Show>
        <Show when={loose().length}>
          <div class="gha-diff-thread">
            <div class="gha-muted">Comments on lines that changed since</div>
            <For each={loose()}>
              {(comment) => <CommentCard author={comment.author} body={comment.body} time={comment.createdAt} url={comment.url} />}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  )
}

export function FilesView(props: {
  files: PullFiles | undefined
  loading: boolean
  error?: string
  pending: readonly DraftComment[]
  onAdd: (comment: DraftComment) => void
  onRemove: (comment: DraftComment) => void
  session?: MountedSession
  url: string
}) {
  const ctx = usePlugin<typeof definition>()
  const [closed, setClosed] = createSignal<ReadonlySet<string>>(new Set())
  const [opened, setOpened] = createSignal<ReadonlySet<string>>(new Set())
  const files = () => props.files?.files ?? []
  const collapsedByDefault = () => files().length > 25
  const isOpen = (path: string) => (collapsedByDefault() ? opened().has(path) : !closed().has(path))
  const toggle = (path: string) => {
    const flip = (set: ReadonlySet<string>) => {
      const next = new Set(set)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    }
    if (collapsedByDefault()) setOpened(flip)
    else setClosed(flip)
  }
  const setAll = (open: boolean) => {
    const all = new Set(files().map((file) => file.path))
    if (collapsedByDefault()) setOpened(open ? all : new Set<string>())
    else setClosed(open ? new Set<string>() : all)
  }
  const totals = createMemo(() =>
    files().reduce((sum, file) => ({ add: sum.add + file.additions, del: sum.del + file.deletions }), { add: 0, del: 0 }),
  )
  const commentsFor = (path: string) => (props.files?.comments ?? []).filter((comment) => comment.path === path)

  return (
    <div class="gha-files">
      <Show when={props.error}>
        <div class="gha-error">{props.error}</div>
      </Show>
      <Show when={props.files} fallback={<div class="gha-empty">{props.loading ? "Loading changes…" : ""}</div>}>
        <div class="gha-files-toolbar">
          <span>
            {files().length} files · <span class="gha-add">+{totals().add}</span> <span class="gha-del">−{totals().del}</span>
          </span>
          <span class="gha-spacer" />
          <ctx.ui.Button variant="ghost" size="small" onClick={() => setAll(true)}>
            Expand all
          </ctx.ui.Button>
          <ctx.ui.Button variant="ghost" size="small" onClick={() => setAll(false)}>
            Collapse all
          </ctx.ui.Button>
        </div>
        <For each={files()}>
          {(file) => (
            <FileDiff
              file={file}
              comments={commentsFor(file.path)}
              pending={props.pending.filter((draft) => draft.path === file.path)}
              open={isOpen(file.path)}
              onToggle={() => toggle(file.path)}
              onAdd={props.onAdd}
              onRemove={props.onRemove}
              session={props.session}
              url={`${props.url}/files`}
            />
          )}
        </For>
      </Show>
    </div>
  )
}
