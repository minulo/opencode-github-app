/** The message of an error thrown by an RPC call or by any other code. */
export function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message
  return String(error)
}

/** The code of a `failed` RPC error, such as `repo_not_found`. */
export function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("data" in error)) return undefined
  const data = (error as { data?: { code?: unknown } }).data
  return typeof data?.code === "string" ? data.code : undefined
}
