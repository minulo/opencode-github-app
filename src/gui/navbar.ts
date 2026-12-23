import ui from "@opencode/ui"
import { services } from "./kit"
import { crumbs, urlOf } from "./nav"
import { icon, iconButton, muted, spacer, text, type Child } from "./parts"
import { bar, sessionsToggle } from "./placement"
import { useState } from "./state"

/** Back and forward through the pages the panel has shown, as in a browser. */
export function navArrows(): Child[] {
  const { nav } = useState()
  return [
    iconButton("arrow-left", "Back", { key: "nav:back", disabled: !nav.canBack(), onPress: nav.back }),
    iconButton("arrow-right", "Forward", { key: "nav:forward", disabled: !nav.canForward(), onPress: nav.forward }),
  ]
}

/** The bar above every page but home: back, forward, the trail to the page, and the page on github.com. */
export function navBar(): UiNode {
  const { nav } = useState()
  const { System } = services()
  const trail = crumbs(nav.route())
  const url = urlOf(nav.route())
  return bar([
    sessionsToggle(),
    ...navArrows(),
    ui.row(
      { align: "center", gap: 2, minW: 0, shrink: true, pl: 4, role: "group", label: "GitHub" },
      trail.flatMap((crumb, index) => {
        const last = index === trail.length - 1
        return [
          index > 0 && muted("/"),
          last
            ? ui.box({ px: 4 }, [text(crumb.label, { size: 12, noWrap: true, color: "text-strong" })])
            : ui.row(
                {
                  key: `crumb:${index}`,
                  px: 4,
                  h: 24,
                  align: "center",
                  radius: 4,
                  minW: 0,
                  shrink: true,
                  role: "link",
                  label: crumb.label,
                  help: crumb.label,
                  focusable: true,
                  hover: "surface-hover",
                  press: "surface-press",
                  hoverGroup: true,
                  onPress: () => nav.go(crumb.route),
                },
                [
                  index === 0
                    ? icon("github", "icon-weak", { hoverGroupColor: "text-strong" })
                    : muted(crumb.label, { noWrap: true, hoverGroupColor: "text-strong", fadeOut: true, minW: 0, shrink: true }),
                ],
              ),
        ]
      }),
    ),
    spacer(),
    !!url && iconButton("copy", "Copy link", { key: "nav:copy", onPress: () => System.CopyText(url) }),
    !!url && iconButton("square-arrow-top-right", "Open this page on GitHub", { key: "nav:open", onPress: () => System.OpenExternal(url) }),
  ])
}
