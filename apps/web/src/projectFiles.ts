export const FILE_DRAG = "application/x-workanything-project-file";
import { currentProjectSession } from "./personalStore";
type Bridge = {
  projectFiles?: (action: string, payload: unknown) => Promise<unknown>;
};
function bridge() {
  return (globalThis as typeof globalThis & { workanythingPersonal?: Bridge })
    .workanythingPersonal;
}
export const hasProjectFiles = () => Boolean(bridge()?.projectFiles);
export function fileCall<T>(
  action: string,
  payload: unknown,
  session = currentProjectSession(),
): Promise<T> {
  const call = bridge()?.projectFiles;
  if (!call)
    return Promise.reject(
      Error("파일 연결은 데스크톱 앱에서 사용할 수 있습니다."),
    );
  return call(action, {
    ...(payload as Record<string, unknown>),
    projectSession: session,
  }) as Promise<T>;
}
export type FileProposal = {
  text: string;
  version: string;
  entry: string;
  tests: string;
};
export type StoredProposal = FileProposal & { revision: string };
export type FileSnapshot = {
  proposal?: StoredProposal;
  name: string;
  relative: string;
  kind: string;
  version: string;
  text?: string;
  url?: string;
  draft?: { text: string; version: string };
};
