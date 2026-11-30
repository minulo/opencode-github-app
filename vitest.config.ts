import solid from "vite-plugin-solid"
import { defineConfig } from "vitest/config"

// The desktop bundle has its own config in vite.config.ts. Tests run in two groups:
// the plugin's logic in plain Node, and the desktop panel in a simulated browser with a stand-in for OpenCode.
export default defineConfig({
  test: {
    projects: [
      {
        test: { name: "logic", include: ["test/**/*.test.ts"], environment: "node" },
      },
      {
        plugins: [solid()],
        resolve: { conditions: ["development", "browser"] },
        test: { name: "panel", include: ["test/**/*.test.tsx"], environment: "jsdom", setupFiles: ["test/setup-panel.ts"] },
      },
    ],
  },
})
