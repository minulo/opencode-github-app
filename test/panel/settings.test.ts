import { afterEach, describe, expect, test } from "vitest"
import type { Settings, ToolSummary } from "../../src/shared/types"
import { closeAll, start, until } from "./host"

afterEach(closeAll)

const settings: Settings = {
  searchRoots: ["~/Code"],
  cloneRoot: "~/Code",
  branchPrefix: "issue-",
  sessionAgent: "build",
  pollSeconds: 60,
  mergeMethod: "squash",
  maxAttempts: 5,
  deleteBranch: true,
  pinned: [],
  removed: [],
  chatsFolder: "~/OpenCode Chats",
  views: [],
}

const tools: ToolSummary[] = [
  { name: "github_app_sessions", description: "Lists the sessions.", kind: "read" },
  { name: "github_app_open", description: "Opens a page.", kind: "panel" },
  { name: "github_app_remove_repository", description: "Removes a repository from the list.", kind: "change" },
]

async function mount() {
  let saved = settings
  const app = await start({
    answers: {
      status: () => ({ ok: true, user: "mona", gh: "/usr/bin/gh", version: "2.97.0" }),
      settings: () => saved,
      updateSettings: (patch: Partial<Settings>) => (saved = { ...saved, ...patch }),
      tools: () => ({ tools }),
    },
  })
  await app.shows("Chats folder", app.settings)
  return app
}

describe("the settings page", () => {
  test("a text field shows what is saved, and saves what is typed into it on Enter", async () => {
    const app = await mount()
    const chats = app.settings().nodes.find((node) => node.props.label === "Chats folder")!.props.editor as { Text(): string }
    expect(chats.Text()).toBe("~/OpenCode Chats")

    await app.type("Chats folder", "~/Chats", { enter: true, where: app.settings })
    await app.type("Search folders", "~/Code, ~/Work,", { enter: true, where: app.settings })

    await until(() => app.called("updateSettings").length === 2)
    expect(app.called("updateSettings")).toEqual([{ chatsFolder: "~/Chats" }, { searchRoots: ["~/Code", "~/Work"] }])
    await until(() => (app.settings().nodes.find((node) => node.props.label === "Search folders")!.props.editor as { Text(): string }).Text() === "~/Code, ~/Work")
  })

  test("a switch saves at once", async () => {
    const app = await mount()

    await app.press("Delete branches after merging", app.settings)

    await until(() => app.called("updateSettings").length)
    expect(app.called("updateSettings")).toEqual([{ deleteBranch: false }])
  })

  test("says whether the GitHub CLI is signed in", async () => {
    const app = await mount()

    await app.shows("Signed in as @mona with gh 2.97.0 (/usr/bin/gh)", app.settings)
  })

  test("says where to choose the panel's typeface", async () => {
    const app = await mount()

    expect(app.settings().has("in UI Font, such as Ubuntu or SF Pro")).toBe(true)
  })

  test("lists the tools agents have for the panel, and which of them ask first", async () => {
    const app = await mount()
    await app.shows("github_app_sessions", app.settings)

    const rows = app.settings().nodes.filter((node) => node.type === "setting" && node.words.startsWith("github_app_"))
    expect(rows.map((row) => [row.words.split("\n")[0], row.children[0].words])).toEqual([
      ["github_app_sessions", "Reads only"],
      ["github_app_open", "Moves the panel"],
      ["github_app_remove_repository", "Asks first"],
    ])
  })
})
