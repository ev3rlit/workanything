/** Host installs this before constructing a document session. No app imports. */
export type PersonalBridge = {
  call(action: string, payload: unknown): Promise<unknown>;
  /** Electron also observes CLI edits. A single-owner mobile experiment does not. */
  pollChanges?: boolean;
};
export function personalBridge(): PersonalBridge | undefined {
  return (
    globalThis as typeof globalThis & { workanythingPersonal?: PersonalBridge }
  ).workanythingPersonal;
}
export function installPersonalBridge(bridge: PersonalBridge): void {
  (
    globalThis as typeof globalThis & { workanythingPersonal?: PersonalBridge }
  ).workanythingPersonal = bridge;
}
