import type { Link } from "@workanything/ade-sdk";
import { wireKey } from "@workanything/ade-sdk/host";
import { Check, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import type { CanvasObject } from "../../document";
import { errorText } from "../model";
import type { CanvasChannels } from "./session";

export function ChannelGrant({
  graph,
  wire,
  name,
  fail,
}: {
  graph: CanvasChannels;
  wire: Link;
  name: string;
  fail: (message: string) => void;
}) {
  const allowed = graph.isGranted(wire);
  const permission = allowed
    ? "허용 취소"
    : wire.mode === "command"
      ? "변경 요청 허용"
      : "데이터 전달 허용";
  const label = [name, wire.output + " → " + wire.input, permission].join(
    " · ",
  );
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={allowed}
      onClick={() => {
        try {
          fail("");
          graph.grant(wire, !allowed);
        } catch (e) {
          fail(errorText(e));
        }
      }}
    >
      {allowed ? (
        <Check size={15} />
      ) : wire.mode === "command" ? (
        "변경 허용"
      ) : (
        "허용"
      )}
    </button>
  );
}

// Show only this output and direct data inputs to its producer. Each decision
// belongs to the current extension instance, never to the shared document.
export function DataReview({
  graph,
  objects,
  wire,
  close,
}: {
  graph: CanvasChannels;
  objects: CanvasObject[];
  wire: Link;
  close: () => void;
}) {
  useSyncExternalStore(graph.host.subscribe, graph.host.snapshot);
  const [error, fail] = useState("");
  const byId = new Map(objects.map((o) => [o.id, o]));
  const inputs = graph.reviewInputs(wire.source);
  return (
    <>
      <header>
        <span>이번 실행에서만 허용</span>
        <button
          type="button"
          data-menu-autofocus
          aria-label="검토 닫기"
          title="검토 닫기"
          onClick={close}
        >
          <X size={16} />
        </button>
      </header>
      {[...inputs, wire].map((link) => {
        const source = byId.get(link.source),
          target = byId.get(link.target);
        if (
          link.mode === "command" ||
          !source ||
          !target ||
          !graph.involvesExtension(link)
        )
          return null;
        const name = source.title + " → " + target.title;
        return (
          <div key={wireKey(link)} className="ade-link-line">
            <div>
              <span>{name}</span>
              <small>
                {link.output} → {link.input}
              </small>
            </div>
            <ChannelGrant graph={graph} wire={link} name={name} fail={fail} />
          </div>
        );
      })}
      {error ? <p role="alert">{error}</p> : null}
    </>
  );
}
