import { describe, expect, test } from "vitest"
import { startSession } from "../src/tui/api"

const started = {
  directory: "/worktrees/issue-8-dependency-dashboard",
  branch: "issue-8-dependency-dashboard",
  title: "#8 Dependency Dashboard",
  prompt: "Work on GitHub issue acme/app#8: Dependency Dashboard",
  sessionID: "ses_8",
  reused: false,
}

/** The parts of OpenCode's terminal interface that starting a session uses. `send` answers its question. */
function terminal(send: boolean) {
  const calls: Array<{ method: string; input: unknown }> = []
  const asked: Array<{ title: string; message: string }> = []
  const navigated: unknown[] = []
  const answers: Record<string, unknown> = { resolveRepo: { directory: "/Users/m/Code/app" }, start: started, send: {} }
  const rpc = new Proxy(
    {},
    {
      get: (_target, name) => (typeof name === "string" && name !== "then" ? async (input: unknown) => (calls.push({ method: name, input }), answers[name]) : undefined),
    },
  )
  const context = {
    client: { rpc: () => rpc },
    ui: {
      dialog: {
        confirm: async (question: { title: string; message: string }) => (asked.push(question), send),
        select: async () => undefined,
      },
      toast: { show: () => undefined },
      tabs: { enabled: () => false, focus: () => undefined },
      router: { navigate: (route: unknown) => void navigated.push(route) },
    },
  }
  const called = (method: string) => calls.filter((call) => call.method === method).map((call) => call.input)
  return { context: context as never, called, asked, navigated }
}

const issue = { repo: "acme/app", number: 8, kind: "issue" as const, title: "Dependency Dashboard" }

describe("starting a session from the terminal", () => {
  test("makes the session, asks before sending its prompt, and sends nothing when told Not now", async () => {
    const { context, called, asked, navigated } = terminal(false)

    await startSession(context, issue, "work", "build")

    expect(called("start")[0]).not.toHaveProperty("send")
    expect(asked.map((question) => question.title)).toEqual(["Send the prompt to the agent now?"])
    expect(asked[0].message).toContain(started.prompt)
    expect(called("send")).toEqual([])
    expect(navigated).toEqual([{ type: "session", sessionID: "ses_8" }])
  })

  test("sends the prompt to the new session when told Send", async () => {
    const { context, called } = terminal(true)

    await startSession(context, issue, "work", "build")

    expect(called("send")).toEqual([{ sessionID: "ses_8", text: started.prompt }])
  })
})
