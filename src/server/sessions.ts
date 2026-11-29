type Listable = { parentID?: unknown; time: { archived?: unknown } }

/** Whether the panel lists a session: not a child session, and not an archived one, which OpenCode's session search leaves out too. */
export function listed(session: Listable) {
  return !session.parentID && !session.time.archived
}
