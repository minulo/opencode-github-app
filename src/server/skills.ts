import { fileURLToPath } from "node:url"

/**
 * The skills the plugin adds to every agent: handing a chat's work to a repository session, and offering a pull
 * request or an issue as a button in a reply. Skills reach every provider, the Claude Agent one included.
 */
export const SKILL_FILES = ["github-app-sessions", "github-app-offers"].map((name) =>
  fileURLToPath(new URL(`../../skills/${name}/SKILL.md`, import.meta.url)),
)
