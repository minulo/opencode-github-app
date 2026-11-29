import { describe, expect, test } from "vitest"
import { resilient } from "../src/shared/resilient"

/** What OpenCode answers while it is still loading the plugin for a location that was idle. */
const unavailable = () => ({ _tag: "RpcError", type: "rpc.unavailable", message: "RPC is unavailable: github-app" })

/** A client whose `inbox` fails with the queued errors, in order, and then answers. */
function client(failures: unknown[]) {
  const calls: unknown[] = []
  const waits: number[] = []
  const api = {
    inbox: async (input: { refresh?: boolean }) => {
      calls.push(input)
      if (failures.length) throw failures.shift()
      return { viewer: "octocat" }
    },
    events: { on: () => () => undefined },
  }
  const sleep = async (ms: number) => {
    waits.push(ms)
  }
  return { api, calls, waits, sleep }
}

describe("resilient", () => {
  test("a call made while the plugin is loading succeeds once it has loaded", async () => {
    const { api, calls, waits, sleep } = client([unavailable(), unavailable()])

    const result = await resilient(() => api, { delays: [10, 20, 40], sleep }).inbox({ refresh: true })

    expect(result).toEqual({ viewer: "octocat" })
    expect(calls).toEqual([{ refresh: true }, { refresh: true }, { refresh: true }])
    expect(waits).toEqual([10, 20])
  })

  test("a failure that isn't about loading is reported at once", async () => {
    const failed = { _tag: "RpcError", type: "failed", message: "gh: not logged in", data: { code: "command_failed" } }
    const { api, calls, waits, sleep } = client([failed])

    await expect(resilient(() => api, { delays: [10, 20], sleep }).inbox({})).rejects.toBe(failed)

    expect(calls).toHaveLength(1)
    expect(waits).toEqual([])
  })

  test("a plugin that never loads is reported after the last wait", async () => {
    const last = unavailable()
    const { api, calls, waits, sleep } = client([unavailable(), unavailable(), last])

    await expect(resilient(() => api, { delays: [10, 20], sleep }).inbox({})).rejects.toBe(last)

    expect(calls).toHaveLength(3)
    expect(waits).toEqual([10, 20])
  })

  test("each attempt uses the current client, which the host replaces when the server restarts", async () => {
    const stale = client([unavailable()])
    const fresh = client([])
    let current = stale.api
    const restart = async () => {
      current = fresh.api
    }

    const result = await resilient(() => current, { delays: [10], sleep: restart }).inbox({})

    expect(result).toEqual({ viewer: "octocat" })
    expect(stale.calls).toHaveLength(1)
    expect(fresh.calls).toHaveLength(1)
  })

  test("every argument reaches the method, so a call keeps the location it was aimed at", async () => {
    const seen: unknown[][] = []
    const api = {
      start: async (...args: unknown[]) => {
        seen.push(args)
        return { branch: "issue-7" }
      },
    }

    await resilient(() => api).start({ number: 7 }, { location: { directory: "/repos/app" } })

    expect(seen).toEqual([[{ number: 7 }, { location: { directory: "/repos/app" } }]])
  })

  test("members that aren't methods come from the current client unchanged", () => {
    const { api } = client([])

    expect(resilient(() => api).events).toBe(api.events)
  })
})
