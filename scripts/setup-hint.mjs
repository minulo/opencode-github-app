import { pathToFileURL } from "node:url"

/**
 * What `npm run setup` prints last: the one manual step, with this folder already filled in.
 * @param {string} directory The plugin's folder.
 * @returns {string}
 */
export function hint(directory) {
  return [
    "",
    "Built. One step is left, and it is done once:",
    "add this folder to your global OpenCode config, ~/.config/opencode/opencode.jsonc",
    "",
    `  "plugins": [${JSON.stringify(directory)}]`,
    "",
    "OpenCode reloads its plugins when that file changes. The desktop app asks once whether to",
    "enable the panel. `npm run dev` builds it again as you work.",
    "",
  ].join("\n")
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(hint(process.cwd()))
