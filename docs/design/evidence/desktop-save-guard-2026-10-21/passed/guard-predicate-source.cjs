function parseSaveState(raw) {
  try {
    if (typeof raw !== "string" || raw.length > 1024)
      return { kind: "unknown" };
    const state = JSON.parse(raw);
    if (state?.version !== 1) return { kind: "unknown" };
    if (state.kind === "none") return { kind: "none" };
    if (
      state.kind === "document" &&
      ["online", "offline", "connecting", "denied"].includes(
        state.connection,
      ) &&
      Number.isSafeInteger(state.pending) &&
      state.pending >= 0 &&
      [state.localReady, state.localStored, state.localError].every(
        (value) => typeof value === "boolean",
      )
    )
      return state;
  } catch {}
  return { kind: "unknown" };
}
function needsSaveConfirmation(state) {
  return (
    state.kind !== "none" &&
    (state.kind !== "document" ||
      state.connection !== "online" ||
      state.pending > 0 ||
      !state.localReady ||
      !state.localStored ||
      state.localError)
  );
}
