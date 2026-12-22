import { createSignal, onCleanup, Show } from "solid-js"
import type { MountedSession } from "@opencode/plugin/gui"
import { inStep } from "./in-step"
import { Shell } from "./shell"
import { besideSessions, Sidebar, sidebarEdge, useFrame } from "./sidebar"

/** The narrowest and widest the session list goes beside the page, in CSS pixels. */
const NARROWEST = 200
const WIDEST = 420
const within = (width: number) => Math.min(WIDEST, Math.max(NARROWEST, Math.round(width)))

/**
 * The GitHub panel as the side region shows it: the session list beside the page while the inner sidebar is open, as
 * in the Copilot app, and the page alone otherwise, on a narrow screen and in the dialog. The page stays mounted
 * when the list opens or closes, so it keeps its place.
 */
export function Frame(props: { session?: MountedSession }) {
  const frame = useFrame()
  const beside = () => besideSessions(frame)
  const edge = () => sidebarEdge(frame)
  /** The width while the user drags the edge; the host keeps it once they let go. */
  const [dragging, setDragging] = createSignal<number>()
  const width = () => dragging() ?? within(frame?.sidebar.width() ?? 260)
  let stop: (() => void) | undefined
  onCleanup(() => stop?.())

  const drag = (event: PointerEvent) => {
    if (!frame) return
    event.preventDefault()
    const from = event.clientX
    const start = width()
    // Dragging away from the list's edge widens it.
    const sign = edge() === "end" ? -1 : 1
    const move = (next: PointerEvent) => setDragging(within(start + sign * (next.clientX - from)))
    stop = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", end)
      stop = undefined
    }
    const end = () => {
      stop?.()
      const value = dragging()
      setDragging(undefined)
      if (value !== undefined) frame.sidebar.resize(value)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", end)
  }

  const nudge = (event: KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0
    if (!step || !frame) return
    event.preventDefault()
    frame.sidebar.resize(within(width() + (edge() === "end" ? -step : step)))
  }

  const classes = () =>
    [
      "gha-frame",
      `gha-frame-${edge()}`,
      beside() ? "gha-frame-beside" : "",
      dragging() !== undefined ? "gha-frame-dragging" : "",
      frame?.sidebar.transition() && frame.animate() ? "gha-frame-animate" : "",
    ]
      .filter(Boolean)
      .join(" ")

  return (
    <div class={classes()}>
      <Show when={beside()}>
        <aside class="gha-frame-sidebar" style={{ width: `${width()}px` }} aria-label="Sessions" onAnimationStart={inStep}>
          <Sidebar beside />
        </aside>
        <div
          class="gha-frame-resize"
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize the session list"
          aria-valuemin={NARROWEST}
          aria-valuemax={WIDEST}
          aria-valuenow={width()}
          onPointerDown={drag}
          onKeyDown={nudge}
        />
      </Show>
      <div class="gha-frame-page">
        <Shell session={props.session} />
      </div>
    </div>
  )
}
