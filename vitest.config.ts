import { defineConfig } from "vitest/config"

// Tests run in two groups, both in plain Node: the plugin's logic, and the desktop panel, built as it is shipped and
// run with a stand-in for OpenCode (test/panel/host.ts).
export default defineConfig({
  test: {
    projects: [
      { test: { name: "logic", include: ["test/*.test.ts"], environment: "node" } },
      { test: { name: "panel", include: ["test/panel/*.test.ts"], environment: "node" } },
    ],
  },
})
