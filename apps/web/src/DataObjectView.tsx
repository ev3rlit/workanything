import { lazy, Suspense } from "react";
import type { DataProps } from "./ReviewObjects";
import "./data-objects.css";
import DataObjectBoundary from "./DataObjectBoundary";
const JsonObject = lazy(() => import("./JsonObject"));
const TableObject = lazy(() => import("./TableObject"));
const OpenApiObject = lazy(() =>
  import("./ApiObjects").then((module) => ({ default: module.OpenApiObject })),
);
const RequestObject = lazy(() =>
  import("./ApiObjects").then((module) => ({ default: module.RequestObject })),
);
const PdfObject = lazy(() =>
  import("./MediaObjects").then((module) => ({ default: module.PdfObject })),
);
const TimedMediaObject = lazy(() =>
  import("./MediaObjects").then((module) => ({
    default: module.TimedMediaObject,
  })),
);
const DecisionObject = lazy(() =>
  import("./ReviewObjects").then((module) => ({
    default: module.DecisionObject,
  })),
);
const BoardObject = lazy(() =>
  import("./ReviewObjects").then((module) => ({ default: module.BoardObject })),
);
export default function DataObjects(
  props: DataProps & { preview?: boolean; onEdit?: () => void },
) {
  const kind = props.object.kind;
  return (
    <div
      className={props.preview ? "ade-values" : "data-object"}
      data-ade-inline={props.preview || undefined}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (props.preview) return;
        window.dispatchEvent(
          new CustomEvent("workanything-design-select", {
            detail: { id: props.object.id },
          }),
        );
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <DataObjectBoundary object={props.object}>
        <Suspense fallback={<p role="status">편집 화면을 불러오는 중…</p>}>
          {["json", "jsonschema"].includes(kind) ? (
            <JsonObject {...props} />
          ) : kind === "table" ? (
            <TableObject {...props} />
          ) : kind === "openapi" ? (
            <OpenApiObject {...props} />
          ) : kind === "request" ? (
            <RequestObject {...props} />
          ) : kind === "pdf" ? (
            <PdfObject {...props} />
          ) : ["audio", "video"].includes(kind) ? (
            <TimedMediaObject {...props} />
          ) : kind === "decision" ? (
            <DecisionObject {...props} />
          ) : kind === "board" ? (
            <BoardObject {...props} />
          ) : null}
        </Suspense>
      </DataObjectBoundary>
    </div>
  );
}
