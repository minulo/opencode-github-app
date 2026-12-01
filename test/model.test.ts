import { describe, expect, test } from "vitest"
import { sessionState, sessionTree } from "../src/gui/model"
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
})
