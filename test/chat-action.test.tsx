import { render } from "solid-js/web"
import { afterEach, describe, expect, test, vi } from "vitest"
import { ChatActionCard } from "../src/gui/chat-card"
import type { ChatAction } from "../src/gui/chat-action"
import { createState } from "../src/gui/state"
import type { BranchStatus } from "../src/shared/types"
import { host, until } from "./host"

const holder = vi.hoisted(() => ({ ctx: undefined as unknown }))

vi.mock("@opencode/plugin/gui", async (original) => ({ ...(await original<object>()), usePlugin: () => holder.ctx }))

const DIRECTORY = "/work/app"
const feature: BranchStatus = { directory: DIRECTORY, repo: "acme/app", branch: "retry-upload", defaultBranch: "main" }
const pull = { kind: "pull", repo: "acme/app", number: 7, title: "Retry uploads", isDraft: false, checks: "success" }

let dispose: (() => void) | undefined

function mount(action: ChatAction, status: BranchStatus, directory: string | undefined = DIRECTORY) {
  const fake = host({
    branch: () => status,
    draftPull: () => ({ title: "Retry uploads", body: "", base: "main", branch: "retry-upload", repo: "acme/app" }),
  })
  holder.ctx = fake.ctx
  const container = document.createElement("div")
  document.body.append(container)
  let state!: ReturnType<typeof createState>
  dispose = render(() => {
    state = createState(fake.ctx as never)
    return <ChatActionCard action={action} directory={directory} />
  }, container)
  const card = () => container.querySelector<HTMLButtonElement>("button.gha-chat-action")
  return { ...fake, container, card, state: () => state }
}

const dialog = (name: string) => document.querySelector<HTMLElement>(`[role="dialog"][aria-label="${name}"]`)

afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.replaceChildren()
})

describe("an offer in the chat", () => {
  test("to open a pull request, on a branch with none, is a Create pull request button that opens the form", async () => {
    const { card } = mount({ action: "create-pull" }, feature)

    await until(() => card()?.textContent?.includes("retry-upload → main"))
    expect(card()!.textContent).toContain("Create pull request")
    expect(card()!.disabled).toBe(false)

    card()!.click()

    await until(() => dialog("Create pull request"))
  })

  test("to open a pull request, once the branch has one, opens it instead", async () => {
    const { card, state } = mount({ action: "create-pull" }, { ...feature, pull: pull as never })

    await until(() => card()?.textContent?.includes("#7"))
    expect(card()!.textContent).toContain("Open pull request")

    card()!.click()

    await until(() => {
      const route = state().nav.route()
      return route.page === "pull" && route.number === 7
    })
    expect(dialog("Create pull request")).toBeNull()
  })

  test("to open a pull request, on the default branch, says why it can't and does nothing", async () => {
    const { card } = mount({ action: "create-pull" }, { ...feature, branch: "main" })

    await until(() => card()?.textContent?.includes("main"))
    expect(card()!.disabled).toBe(true)
  })

  test("to create an issue is a Create issue button that opens the form, filled in", async () => {
    const { card } = mount({ action: "create-issue", title: "Uploads retry forever", body: "Steps to reproduce" }, feature)

    await until(() => card()?.textContent?.includes("Uploads retry forever · acme/app"))
    expect(card()!.textContent).toContain("Create issue")

    card()!.click()

    const form = await until(() => dialog("New issue"))
    expect(form.querySelector<HTMLInputElement>('input[aria-label="Title"]')!.value).toBe("Uploads retry forever")
    await until(() => form.querySelector<HTMLInputElement>('input[aria-label="Repository"]')!.value === "acme/app")
  })
})
