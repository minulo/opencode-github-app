import { render } from "solid-js/web"
import { afterEach, describe, expect, test, vi } from "vitest"
import { SettingsView } from "../src/gui/settings"
import { toolSummaries } from "../src/server/tools"
import { createState } from "../src/gui/state"
import type { Settings } from "../src/shared/types"
import { host, until } from "./host"

const holder = vi.hoisted(() => ({ ctx: undefined as unknown }))

vi.mock("@opencode/plugin/gui", async (original) => ({ ...(await original<object>()), usePlugin: () => holder.ctx }))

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

let dispose: (() => void) | undefined

afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
})

describe("the settings page", () => {
  test("the Chats folder shows where new chats run, and saves the folder typed into it", async () => {
    let saved = settings
    const fake = host({
      status: () => ({ ok: true, user: "mona", gh: "/usr/bin/gh", version: "2.97.0" }),
      settings: () => saved,
      agentMergeJobs: () => ({ jobs: [] }),
      updateSettings: (patch: Partial<Settings>) => (saved = { ...saved, ...patch }),
    })
    holder.ctx = fake.ctx
    const container = document.createElement("div")
    document.body.append(container)
    dispose = render(() => {
      createState(fake.ctx as never)
      return <SettingsView />
    }, container)

    const input = await until(() => container.querySelector<HTMLInputElement>('input[aria-label="Chats folder"]'))
    await until(() => input.value === "~/OpenCode Chats")
    input.value = "~/Chats"
    input.dispatchEvent(new InputEvent("input", { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))

    await until(() => fake.calls.some((call) => call.method === "updateSettings"))
    expect(fake.calls.filter((call) => call.method === "updateSettings").map((call) => call.input)).toEqual([{ chatsFolder: "~/Chats" }])
  })

  test("lists the tools agents have for the panel, and which of them ask first", async () => {
    const fake = host({
      status: () => ({ ok: true, user: "mona", gh: "/usr/bin/gh", version: "2.97.0" }),
      settings: () => settings,
      agentMergeJobs: () => ({ jobs: [] }),
      tools: () => ({ tools: toolSummaries() }),
    })
    holder.ctx = fake.ctx
    const container = document.createElement("div")
    document.body.append(container)
    dispose = render(() => {
      createState(fake.ctx as never)
      return <SettingsView />
    }, container)

    const rows = await until(() => {
      const found = [...container.querySelectorAll<HTMLElement>("[data-setting]")].filter((row) => row.textContent?.startsWith("github_app_"))
      return found.length === 7 && found
    })
    const row = (name: string) => rows.find((element) => element.textContent?.startsWith(name))!.textContent
    expect(row("github_app_sessions")).toContain("Reads only")
    expect(row("github_app_remove_repository")).toContain("Asks first")
  })
})
