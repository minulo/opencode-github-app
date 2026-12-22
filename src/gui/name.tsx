import { onCleanup, onMount, type JSX } from "solid-js"

/** How fast a long name slides, in pixels a second: the same for every name, so a longer one takes longer. */
const SPEED = 60
/** Room left after the last letter, clear of the fade at the edge. */
const CLEAR = 4

/**
 * A row's title. One too long for its row fades at the edge, and slides to its end while the row is pointed at or has
 * the keyboard, past whatever the row's buttons cover. The style does the moving; this says how far and for how long.
 */
export function Name(props: { children: JSX.Element }) {
  let box!: HTMLDivElement
  let text!: HTMLSpanElement
  onMount(() => {
    const row = box.closest<HTMLElement>(".gha-row")
    if (!row) return
    const measure = () => {
      const actions = row.querySelector<HTMLElement>(":scope > .gha-row-actions:not(.gha-row-actions-visible)")
      // Buttons that lie over the title hide part of it. Beside the line counts they lie over those instead.
      const covered = actions && actions.previousElementSibling === box.parentElement ? actions.offsetWidth : 0
      const hidden = text.offsetWidth + covered - box.clientWidth
      const slide = hidden > 0 ? hidden + CLEAR : 0
      row.style.setProperty("--gha-actions", `${covered}px`)
      box.style.setProperty("--gha-slide", `${-slide}px`)
      box.style.setProperty("--gha-slide-lead", slide ? "12px" : "0px")
      box.style.setProperty("--gha-slide-time", `${(slide / SPEED).toFixed(2)}s`)
    }
    row.addEventListener("pointerenter", measure)
    row.addEventListener("focusin", measure)
    onCleanup(() => {
      row.removeEventListener("pointerenter", measure)
      row.removeEventListener("focusin", measure)
    })
  })
  return (
    <div class="gha-row-title gha-name" ref={box}>
      <span ref={text}>{props.children}</span>
    </div>
  )
}
