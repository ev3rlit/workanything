import type { SessionStatus } from "./document";

// Only the currently displayed document participates in the desktop save guard.
// This is an observation of existing persistence, never a flush or write request.
export const NO_CURRENT_DOCUMENT = JSON.stringify({ version: 1, kind: "none" });

export function documentSaveState(
  state: Pick<
    SessionStatus,
    "connection" | "pending" | "localReady" | "localStored" | "localError"
  >,
) {
  return JSON.stringify({
    version: 1,
    kind: "document",
    connection: state.connection,
    pending: state.pending,
    localReady: state.localReady,
    localStored: state.localStored,
    localError: Boolean(state.localError),
  });
}
