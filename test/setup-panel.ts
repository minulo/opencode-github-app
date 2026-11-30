import { afterEach } from "vitest"

// The panel keeps its place and its drafts with the window. Each test gets a fresh window.
afterEach(() => sessionStorage.clear())
