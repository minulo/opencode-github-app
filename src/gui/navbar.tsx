import { For, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { definition } from "./definition"
import { crumbs, urlOf } from "./nav"
import { SessionsToggle } from "./sidebar"
import { useState } from "./state"

/** Back and forward through the pages the panel has shown, as in a browser. */
export function NavArrows() {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  return (
    <div class="gha-nav-arrows">
      <ui.Tooltip value="Back">
        <ui.IconButton icon="arrow-left" label="Back" variant="ghost" size="small" disabled={!state.nav.canBack()} onClick={state.nav.back} />
      </ui.Tooltip>
      <ui.Tooltip value="Forward">
        <ui.IconButton icon="arrow-right" label="Forward" variant="ghost" size="small" disabled={!state.nav.canForward()} onClick={state.nav.forward} />
      </ui.Tooltip>
    </div>
  )
}

/** The bar above every page but home: back, forward, the trail to the page, and the page on github.com. */
export function NavBar() {
  const ctx = usePlugin<typeof definition>()
  const state = useState()
  const ui = ctx.ui
  const trail = () => crumbs(state.nav.route())
  return (
    <nav class="gha-navbar" aria-label="GitHub">
      <SessionsToggle in="page" />
      <NavArrows />
      <ol class="gha-crumbs">
        <For each={trail()}>
          {(crumb, index) => (
            <li class="gha-crumb">
              <Show when={index() > 0}>
                <span class="gha-crumb-separator" aria-hidden="true">
                  /
                </span>
              </Show>
              <Show
                when={index() < trail().length - 1}
                fallback={
                  <span class="gha-crumb-current gha-ellipsis" aria-current="page">
                    {crumb.label}
                  </span>
                }
              >
                <button class="gha-crumb-link gha-ellipsis" title={crumb.label} onClick={() => state.nav.go(crumb.route)}>
                  <Show when={index() === 0} fallback={crumb.label}>
                    <ui.Icon name="github" size="small" />
                  </Show>
                </button>
              </Show>
            </li>
          )}
        </For>
      </ol>
      <span class="gha-spacer" />
      <Show when={urlOf(state.nav.route())}>
        {(url) => (
          <>
            <ui.Tooltip value="Copy link">
              <ui.IconButton icon="copy" label="Copy link" variant="ghost" size="small" onClick={() => void ctx.system.copy(url())} />
            </ui.Tooltip>
            <ui.Tooltip value="Open this page on GitHub">
              <ui.IconButton icon="square-arrow-top-right" label="Open this page on GitHub" variant="ghost" size="small" onClick={() => ctx.system.openExternal(url())} />
            </ui.Tooltip>
          </>
        )}
      </Show>
    </nav>
  )
}
