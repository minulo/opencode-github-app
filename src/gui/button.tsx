import { Show, type JSX } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { definition } from "./definition"

type Icon = Parameters<ReturnType<typeof usePlugin<typeof definition>>["ui"]["Icon"]>[0]["name"]

/**
 * A button with words on it, in the panel and its dialogs. `contrast` is the filled one: the thing to do next, one to a
 * screen. The host's own button has a gradient, an edge and a shadow, which stand out from the panel's flat lists.
 */
export function Button(props: {
  variant?: "neutral" | "contrast" | "ghost" | "danger"
  icon?: Icon
  /** Something it started is still running: it shows so, and can't be pressed again. */
  busy?: boolean
  disabled?: boolean
  onClick: () => void
  children: JSX.Element
}) {
  const ui = usePlugin<typeof definition>().ui
  return (
    <button
      type="button"
      class="gha-button"
      data-variant={props.variant ?? "neutral"}
      disabled={props.disabled || props.busy}
      aria-busy={props.busy || undefined}
      onClick={() => props.onClick()}
    >
      <Show when={props.busy} fallback={<Show when={props.icon}>{(name) => <ui.Icon name={name()} size="small" />}</Show>}>
        <ui.Loader size="small" />
      </Show>
      <span>{props.children}</span>
    </button>
  )
}
