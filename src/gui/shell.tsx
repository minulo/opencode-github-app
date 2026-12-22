import { Match, Show, Switch } from "solid-js"
import type { MountedSession } from "@opencode/plugin/gui"
import { itemKey } from "../shared/types"
import { Hub } from "./hub"
import { inStep } from "./in-step"
import { IssueView } from "./issue"
import { NavBar } from "./navbar"
import type { Route } from "./nav"
import { PullView } from "./pull"
import { RepoView } from "./repo"
import { useState } from "./state"

/**
 * The GitHub panel: one view that goes from page to page, as a browser tab on github.com does. Home is the list of
 * sessions, pull requests and issues; the other pages are a repository, a pull request and an issue.
 */
export function Shell(props: { session?: MountedSession }) {
  const state = useState()
  const route = () => state.nav.route()
  const at = <Page extends Route["page"]>(page: Page) => {
    const value = route()
    return value.page === page ? (value as Extract<Route, { page: Page }>) : undefined
  }
  return (
    <div class="gha-shell" onAnimationStart={inStep}>
      {/* Home stays mounted while another page shows, so its lists, its search and its place come back as they were. */}
      <div class={`gha-page${route().page === "home" ? "" : " gha-page-hidden"}`}>
        <Hub onOpen={(item) => (item.kind === "issue" ? state.openIssue(item) : state.openPull(item))} />
      </div>
      <Show when={route().page !== "home"}>
        <div class="gha-page">
          <NavBar />
          <Switch>
            <Match when={at("repo")}>
              {(value) => (
                <Show when={value().repo} keyed>
                  <RepoView repo={value().repo} tab={value().tab} onTab={(tab) => state.nav.go({ ...value(), tab })} />
                </Show>
              )}
            </Match>
            <Match when={at("pull")}>
              {(value) => (
                <Show when={itemKey(value())} keyed>
                  <PullView item={value()} session={props.session} tab={value().tab ?? "conversation"} onTab={(tab) => state.nav.go({ ...value(), tab })} />
                </Show>
              )}
            </Match>
            <Match when={at("issue")}>
              {(value) => (
                <Show when={itemKey(value())} keyed>
                  <IssueView
                    item={value()}
                    // The address of a pull request written as an issue's: the page takes the issue's place in the history.
                    onPull={(ref) => state.nav.replace({ page: "pull", ...ref })}
                    popOut={() => state.popOut(value())}
                  />
                </Show>
              )}
            </Match>
          </Switch>
        </div>
      </Show>
    </div>
  )
}
