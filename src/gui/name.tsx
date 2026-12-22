import { onCleanup, onMount, type JSX } from "solid-js"

/** How fast a long name slides, in pixels a second: the same for every name, so a longer one takes longer. */
const SPEED = 60
/** Room left after the last letter, so it rests clear of the fade: as wide as `--gha-fade` in the stylesheet. */
const CLEAR = 32

/**
 * A row's title. One too long for its row fades out at the edge, and slides to its end while the row is pointed at or
 * has the keyboard, past whatever the row's buttons cover. One that fits has no fade, however close to the edge it
 * comes. The style does the fading and the moving; this says which titles, how far and for how long.
 */
export function Name(props: { children: JSX.Element }) {
  let box!: HTMLSpanElement
  let text!: HTMLSpanElement
  onMount(() => {
    const fits = () => {
      box.classList.toggle("gha-name-long", text.getBoundingClientRect().width > box.getBoundingClientRect().width + 0.5)
    }
    fits()
    if (typeof ResizeObserver !== "undefined") {
      const sizes = new ResizeObserver(fits)
      sizes.observe(box)
      sizes.observe(text)
      onCleanup(() => sizes.disconnect())
    }

    const row = box.closest<HTMLElement>(".gha-row, .gha-folder-header")
    if (!row) return
    const measure = () => {
      const room = box.getBoundingClientRect()
      const actions = row.querySelector<HTMLElement>(":scope > :is(.gha-row-actions, .gha-folder-actions)")
      // Buttons lie over the row's end, and so over the end of a title that reaches that far.
      const covered = actions ? Math.max(0, Math.ceil(room.right - actions.getBoundingClientRect().left)) : 0
      const hidden = Math.ceil(text.getBoundingClientRect().width + covered - room.width)
      const slide = hidden > 0 ? hidden + CLEAR : 0
      box.classList.toggle("gha-name-slides", slide > 0)
      box.style.setProperty("--gha-under", `${covered}px`)
      box.style.setProperty("--gha-slide", `${-slide}px`)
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
    <span class="gha-row-title gha-name" ref={box}>
      <span ref={text}>{props.children}</span>
    </span>
  )
}
