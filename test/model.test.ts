import { describe, expect, test } from "vitest"
import { countBackground, sessionState, sessionTree, stateLabel, stateWords } from "../src/gui/model"
import type { BranchPull, RepoEntry, SessionEntry } from "../src/shared/types"

function session(id: string, fields: Partial<SessionEntry> = {}): SessionEntry {
  return {
    id,
    title: `Session ${id}`,
    directory: `/work/${id}`,
    status: "idle",
    worktree: false,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...fields,
  }
}

function repo(name: string, fields: Partial<RepoEntry> = {}): RepoEntry {
  return {
    repo: name,
    url: `https://github.com/${name}`,
    isPrivate: false,
    isFork: false,
    isArchived: false,
    sources: ["local"],
    pinned: false,
    sessions: 0,
    local: { directory: `/src/${name.split("/")[1]}` },
    ...fields,
  }
}

function pull(repoName: string, number: number, fields: Partial<BranchPull> = {}): BranchPull {
  return {
    repo: repoName,
    number,
    title: `Pull ${number}`,
    url: `https://github.com/${repoName}/pull/${number}`,
    state: "OPEN",
    isDraft: false,
    checks: "success",
    ...fields,
  }
}

const none = { sessions: [] as SessionEntry[], repos: [] as RepoEntry[] }

describe("sessionTree", () => {
  test("sessions outside any repository are chats, newest first", () => {
    const tree = sessionTree({
      ...none,
      sessions: [session("old", { updatedAt: 10 }), session("new", { updatedAt: 30 }), session("mid", { updatedAt: 20 })],
    })

    expect(tree.chats.map((entry) => entry.id)).toEqual(["new", "mid", "old"])
    expect(tree.folders).toEqual([])
  })

  test("a repository's sessions sit under it, and folders follow their newest session", () => {
    const tree = sessionTree({
      ...none,
      repos: [repo("canonical/rockcraft"), repo("canonical/charmcraft")],
      sessions: [
        session("r1", { repo: "canonical/rockcraft", updatedAt: 10 }),
        session("c1", { repo: "canonical/charmcraft", updatedAt: 50 }),
        session("r2", { repo: "canonical/rockcraft", updatedAt: 20 }),
      ],
    })

    expect(tree.folders.map((folder) => [folder.repo, folder.sessions.map((entry) => entry.id)])).toEqual([
      ["canonical/charmcraft", ["c1"]],
      ["canonical/rockcraft", ["r2", "r1"]],
    ])
    expect(tree.folders[0].entry?.local?.directory).toBe("/src/charmcraft")
    expect(tree.chats).toEqual([])
  })

  test("a session in a repository the catalog doesn't list still gets a folder", () => {
    const tree = sessionTree({ ...none, sessions: [session("x", { repo: "someone/else" })] })

    expect(tree.folders).toEqual([{ repo: "someone/else", entry: undefined, sessions: [session("x", { repo: "someone/else" })] }])
  })

  test("a repository you added is a folder even without sessions, after the ones with sessions", () => {
    const tree = sessionTree({
      ...none,
      repos: [repo("a/added"), repo("a/busy"), repo("a/pinned-before", { pinned: true })],
      added: ["a/added"],
      sessions: [session("b", { repo: "a/busy" })],
    })

    expect(tree.folders.map((folder) => [folder.repo, folder.sessions.length])).toEqual([
      ["a/busy", 1],
      ["a/added", 0],
      ["a/pinned-before", 0],
    ])
  })

  test("repositories you haven't added and that have no sessions are offered by Add repository, cloned ones first", () => {
    const tree = sessionTree({
      ...none,
      repos: [repo("a/remote", { local: undefined, sources: ["contributed"] }), repo("a/busy"), repo("a/idle")],
      sessions: [session("b", { repo: "a/busy" })],
    })

    expect(tree.folders.map((folder) => folder.repo)).toEqual(["a/busy"])
    expect(tree.available.map((entry) => entry.repo)).toEqual(["a/idle", "a/remote"])
  })

  test("a removed repository leaves the list with its sessions, and Add repository offers it again", () => {
    const tree = sessionTree({
      ...none,
      repos: [repo("a/gone", { pinned: true }), repo("a/kept")],
      added: ["a/gone"],
      removed: ["a/gone"],
      sessions: [session("g", { repo: "a/gone" }), session("k", { repo: "a/kept" }), session("chat")],
    })

    expect(tree.folders.map((folder) => folder.repo)).toEqual(["a/kept"])
    expect(tree.available.map((entry) => entry.repo)).toEqual(["a/gone"])
    expect(tree.chats.map((entry) => entry.id)).toEqual(["chat"])
  })

  test("the session on screen stays listed when its repository was removed, alone in its folder", () => {
    const tree = sessionTree({
      ...none,
      repos: [repo("a/gone")],
      removed: ["a/gone"],
      sessions: [session("here", { repo: "a/gone" }), session("other", { repo: "a/gone" })],
      current: "here",
    })

    expect(tree.folders.map((folder) => [folder.repo, folder.sessions.map((entry) => entry.id)])).toEqual([["a/gone", ["here"]]])
  })

  test("a session carries the pull request of its branch, whatever its state", () => {
    const tree = sessionTree({
      ...none,
      repos: [repo("a/app")],
      pulls: { "a/app\nfix/login": pull("a/app", 7, { state: "MERGED" }), "a/other\nfix/login": pull("a/other", 8) },
      sessions: [
        session("with", { repo: "a/app", branch: "fix/login" }),
        session("without", { repo: "a/app", branch: "main" }),
      ],
    })

    const [first, second] = tree.folders[0].sessions
    expect([first.id, first.pull?.number, first.pull?.state]).toEqual(["with", 7, "MERGED"])
    expect([second.id, second.pull]).toEqual(["without", undefined])
  })

  test("the filter keeps a repository whose name matches, with all of its sessions", () => {
    const tree = sessionTree({
      ...none,
      repos: [repo("canonical/rockcraft"), repo("canonical/charmcraft"), repo("canonical/rocks-toolbox")],
      sessions: [session("r", { repo: "canonical/rockcraft", title: "Fix docs" }), session("c", { repo: "canonical/charmcraft" })],
      filter: "ROCK",
    })

    expect(tree.folders.map((folder) => [folder.repo, folder.sessions.map((entry) => entry.id)])).toEqual([["canonical/rockcraft", ["r"]]])
    expect(tree.available.map((entry) => entry.repo)).toEqual(["canonical/rocks-toolbox"])
  })

  test("the filter keeps only the matching sessions of a repository whose name doesn't match", () => {
    const tree = sessionTree({
      ...none,
      repos: [repo("canonical/charmcraft")],
      sessions: [
        session("hit", { repo: "canonical/charmcraft", title: "Valkey library investigation" }),
        session("branch", { repo: "canonical/charmcraft", title: "Other", branch: "feat/valkey" }),
        session("miss", { repo: "canonical/charmcraft", title: "Vcs type question" }),
        session("chat", { title: "Valkey notes" }),
        session("nochat", { title: "Lunch" }),
      ],
      filter: "valkey",
    })

    expect(tree.folders.map((folder) => folder.sessions.map((entry) => entry.id))).toEqual([["hit", "branch"]])
    expect(tree.chats.map((entry) => entry.id)).toEqual(["chat"])
  })
})

describe("what a session's row says the agent is doing", () => {
  const entry = (fields: Partial<SessionEntry> = {}) => session("ses_1", fields)

  test("a request for approval comes first, then a question, then work in progress", () => {
    expect(sessionState(entry({ status: "running" }), { running: true, approval: true, question: true })).toBe("approval")
    expect(sessionState(entry({ status: "running" }), { running: true, question: true })).toBe("question")
    expect(sessionState(entry({ status: "running" }))).toBe("working")
    expect(sessionState(entry(), { running: true })).toBe("working")
  })

  test("a run that failed says so until the next one", () => {
    expect(sessionState(entry({ outcome: "failed", idleAt: 3_000, viewedAt: 4_000 }))).toBe("failed")
    expect(sessionState(entry({ outcome: "failed", status: "running" }))).toBe("working")
  })

  test("a session that finished after you last looked is unread, unless it is the one on screen", () => {
    expect(sessionState(entry({ idleAt: 3_000, viewedAt: 2_000 }))).toBe("unread")
    expect(sessionState(entry({ idleAt: 3_000 }))).toBe("unread")
    expect(sessionState(entry({ idleAt: 3_000, viewedAt: 2_000 }), { current: true })).toBe("idle")
    expect(sessionState(entry({ idleAt: 3_000, viewedAt: 4_000 }))).toBe("idle")
    expect(sessionState(entry())).toBe("idle")
  })

  test("work left running in the background counts as running, after the agent's own run and what waits for you", () => {
    const shell = { shells: 1, subagents: 0, others: 0 }
    // OpenCode calls the session idle and records how the run ended; the shell is still going.
    expect(sessionState(entry({ outcome: "succeeded", idleAt: 3_000, viewedAt: 2_000 }), { background: shell })).toBe("background")
    expect(sessionState(entry({ outcome: "failed", idleAt: 3_000 }), { background: shell })).toBe("background")
    expect(sessionState(entry(), { running: true, background: shell })).toBe("working")
    expect(sessionState(entry(), { approval: true, background: shell })).toBe("approval")
    expect(sessionState(entry(), { question: true, background: shell })).toBe("question")
  })

  test("a run that was stopped says so until the next one, seen or not", () => {
    expect(sessionState(entry({ outcome: "interrupted", idleAt: 3_000, viewedAt: 4_000 }))).toBe("stopped")
    expect(sessionState(entry({ outcome: "interrupted", idleAt: 3_000, viewedAt: 2_000 }))).toBe("stopped")
    expect(sessionState(entry({ outcome: "interrupted", status: "running" }))).toBe("working")
  })

  test("a run that succeeded is done once you have seen it, and unread until then", () => {
    expect(sessionState(entry({ outcome: "succeeded", idleAt: 3_000, viewedAt: 4_000 }))).toBe("done")
    expect(sessionState(entry({ outcome: "succeeded", idleAt: 3_000, viewedAt: 2_000 }), { current: true })).toBe("done")
    expect(sessionState(entry({ outcome: "succeeded", idleAt: 3_000, viewedAt: 2_000 }))).toBe("unread")
  })
})

describe("the work a session left running in the background", () => {
  test("is counted by kind: shells, subagents, and the rest", () => {
    expect(countBackground([{ kind: "shell" }, { kind: "subagent" }, { kind: "shell" }, { kind: "video" }, { kind: "codemode" }])).toEqual({
      shells: 2,
      subagents: 1,
      others: 2,
    })
  })

  test("is nothing when no job is running", () => {
    expect(countBackground([])).toBeUndefined()
    expect(sessionState(session("ses_1"), { background: countBackground([]) })).toBe("idle")
  })

  test("is named in a sentence for the mark, and in a few words for the row", () => {
    const cases: Array<[{ shells: number; subagents: number; others: number }, string, string]> = [
      [{ shells: 1, subagents: 0, others: 0 }, "Running 1 shell in the background", "1 shell running"],
      [{ shells: 2, subagents: 0, others: 0 }, "Running 2 shells in the background", "2 shells running"],
      [{ shells: 0, subagents: 1, others: 0 }, "Running 1 subagent in the background", "1 subagent running"],
      [{ shells: 0, subagents: 0, others: 1 }, "Running 1 task in the background", "1 task running"],
      [{ shells: 2, subagents: 1, others: 0 }, "Running 2 shells and 1 subagent in the background", "3 tasks running"],
      [{ shells: 1, subagents: 2, others: 3 }, "Running 1 shell, 2 subagents and 3 other tasks in the background", "6 tasks running"],
    ]
    for (const [work, sentence, words] of cases) {
      expect(stateLabel("background", work)).toBe(sentence)
      expect(stateWords("background", work)).toBe(words)
    }
  })
})

describe("how a row names its state", () => {
  test("every state has a sentence, and the calm ones have no words in the row", () => {
    const cases: Array<[Parameters<typeof stateLabel>[0], string, string | undefined]> = [
      ["approval", "Needs your approval", "Needs approval"],
      ["question", "Asked you a question", "Asked a question"],
      ["working", "Working", "Working"],
      ["failed", "Failed", "Failed"],
      ["stopped", "Stopped before it finished", "Stopped"],
      ["unread", "Finished while you were away", "Done"],
      ["done", "Finished", undefined],
      ["idle", "Idle", undefined],
    ]
    for (const [state, sentence, words] of cases) {
      expect(stateLabel(state)).toBe(sentence)
      expect(stateWords(state)).toBe(words)
    }
  })
})
