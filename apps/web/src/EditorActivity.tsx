import { createContext, useContext, type ReactNode } from "react";

/** Hidden editors retain their document but must not issue device requests. */
export const EditorActivity = createContext(true);
export function ActiveEditorSurface({ children }: { children: ReactNode }) {
  return useContext(EditorActivity) ? children : null;
}
