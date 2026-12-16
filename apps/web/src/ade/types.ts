import type { CanvasObject, DocumentSession } from "../document";
import type { AdeData } from "./model";
export type SurfaceProps = {
  session: DocumentSession;
  object: CanvasObject;
  data: AdeData;
  objects: CanvasObject[];
  projectId?: string;
  selectedIds?: string[];
  editing: boolean;
  active: boolean;
  readOnly: boolean;
  full: boolean;
  compact: boolean;
  zoom?: number;
  focusButton?: import("react").ReactNode;
  report: (message: string) => void;
};
