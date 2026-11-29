export type ResilientOptions = {
  /** How long to wait before each further attempt, in milliseconds. */
  delays?: readonly number[]
  sleep?: (ms: number) => Promise<void>
}

/**
 * OpenCode unloads a location's plugins once the location has been idle for a few minutes, and loads them again on
 * the next request. That request, and any other made in the ~150ms the load takes, is answered `rpc.unavailable`, as
 * is the first request to a location OpenCode has not opened before, such as a new worktree. The handler has not run
 * in either case, so trying again is safe for every method.
 */
const DELAYS = [150, 300, 600, 1200, 2400, 2400] as const

function unavailable(error: unknown) {
  return !!error && typeof error === "object" && (error as { type?: unknown }).type === "rpc.unavailable"
}

/**
 * An RPC client whose calls wait and try again while OpenCode is loading the plugin. `client` is read for every
 * attempt, because the host replaces its client when the server restarts.
 */
export function resilient<T extends object>(client: () => T, options: ResilientOptions = {}): T {
  const delays = options.delays ?? DELAYS
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  return new Proxy({} as T, {
    get(_target, name) {
      const member = Reflect.get(client(), name)
      if (typeof member !== "function") return member
      return async (...args: unknown[]) => {
        for (let attempt = 0; ; attempt++) {
          const current = client()
          try {
            return await (Reflect.get(current, name) as (...args: unknown[]) => unknown).apply(current, args)
          } catch (error) {
            if (!unavailable(error) || attempt >= delays.length) throw error
            await sleep(delays[attempt])
          }
        }
      }
    },
  })
}
