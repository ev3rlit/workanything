import { lazy, useEffect, useState } from "react";
import type { CanvasObject, DocumentSession } from "../../document";
import { allowedAsset } from "../assets";
import { ade, errorText } from "../model";
import { imageUrl } from "../art/pixels";
export { imageUrl } from "../art/pixels";
import { Slider } from "../widgets";
import { experiment } from "../game/experiment";
import { TrialGraph } from "../game/TrialReview";
const CompareModels = lazy(() => import("./CompareModels"));
export function Photo({
  session,
  url,
  label,
}: {
  session: DocumentSession;
  url: string;
  label: string;
}) {
  const [src, set] = useState(""),
    [error, fail] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let object = "";
    set("");
    fail("");
    allowedAsset(session, url, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        if (!/^image\/(jpeg|png|webp|gif)$/i.test(blob.type))
          throw Error("확인할 수 없는 이미지 형식");
        object = URL.createObjectURL(blob);
        set(object);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(errorText(e));
      });
    return () => {
      controller.abort();
      if (object) URL.revokeObjectURL(object);
    };
  }, [session, url]);
  return error ? (
    <small>{error}</small>
  ) : src ? (
    <img src={src} alt={label} />
  ) : null;
}
export default function Visual({
  before,
  after,
  session,
  report,
}: {
  before: CanvasObject;
  after: CanvasObject;
  session: DocumentSession;
  report: (message: string) => void;
}) {
  const [opacity, set] = useState(0.5);
  const left = imageUrl(before),
    right = imageUrl(after);
  if (left && right)
    return (
      <>
        <div className="ade-overlay-images">
          <Photo session={session} url={left} label="기준" />
          <span style={{ opacity }}>
            <Photo session={session} url={right} label="변경" />
          </span>
        </div>
        <Slider
          label="변경안 불투명도"
          value={opacity}
          min={0}
          max={1}
          step={0.01}
          onCommit={set}
          report={report}
        />
      </>
    );
  if (
    ["model", "game"].includes(ade(before)?.tool ?? "") &&
    !ade(before)?.asset &&
    !ade(after)?.asset
  )
    return <CompareModels {...{ before, after, report, session }} />;
  if (ade(before)?.kind === "trials" && ade(after)?.kind === "trials") {
    try {
      return (
        <>
          {[before, after].map((o, i) => (
            <TrialGraph
              key={i}
              index={-1}
              exp={experiment(ade(o)?.experiment)}
            />
          ))}
        </>
      );
    } catch {
      return <small>다른 버전의 결과입니다.</small>;
    }
  }
  return null;
}
