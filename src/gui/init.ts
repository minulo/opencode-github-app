import plugin from "@opencode/plugin"
import { addDialogs } from "./dialogs"
import { panel } from "./frame"
import { changed, start } from "./kit"
import { onPrefs } from "./remember"
import { createState } from "./state"

export = plugin.defineWindow((ctx) => {
  start(ctx)
  createState()
  onPrefs(changed)
  addDialogs()
  ctx.AddPanel({
    id: "github",
    title: "GitHub",
    icon: "github",
    render: (view, props) => panel(view, { placement: props.placement === "mobile" ? "narrow" : "side", width: props.width }),
  })
})
