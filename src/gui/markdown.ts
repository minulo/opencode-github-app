/** What a reference must not be found inside: code, links, and addresses. */
const SKIP = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`|\[[^\]\n]*\]\([^)\n]*\)|<https?:[^>\s]*>|https?:\/\/\S+)/g

const REFERENCE = /(^|[\s(])((?:[\w.-]+\/[\w.-]+)?#(\d+))(?![\w-])/g

/**
 * Turns `#12` and `owner/repo#12` in a comment into links, as GitHub does when it shows the comment. The address is
 * the issue's: GitHub sends it on to the pull request when the number is one, and so does the panel.
 */
export function linkify(text: string, repo: string) {
  return text
    .split(SKIP)
    .map((part, index) =>
      index % 2
        ? part
        : part.replace(REFERENCE, (_, before: string, reference: string, number: string) => {
            const target = reference.startsWith("#") ? repo : reference.slice(0, reference.indexOf("#"))
            return `${before}[${reference}](https://github.com/${target}/issues/${number})`
          }),
    )
    .join("")
}
