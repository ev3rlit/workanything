import { useOperation } from "../useOperation";
import { useRef, useState } from "react";
import { ArrowUpRight, Check, Images, Square } from "lucide-react";
import type { ImageSet as Manifest } from "@workanything/ade-sdk/images";
import { revealObject } from "../../objectSearch";
import type { CanvasObject, DocumentSession } from "../../document";
import { referenceIndex } from "../access";
import { Raster, useImage } from "../art/Images";
import { imageUrl } from "../art/pixels";
import { ade } from "../model";
import type { SurfaceProps } from "../types";
import { useOutdated } from "../freshness";
import { runs } from "./run";
import { collection, importSet, selectImage } from "./images";
import "./images.css";

function Photo({
  session,
  item,
  active,
}: {
  session: DocumentSession;
  item: CanvasObject;
  active: boolean;
}) {
  const { pixels, error } = useImage(session, item, active, true, 640);
  return pixels ? (
    <Raster pixels={pixels} label={item.title} max={640} />
  ) : error ? (
    <span role="alert">{error}</span>
  ) : null;
}

function candidates(
  session: DocumentSession,
  object: CanvasObject,
  objects: CanvasObject[],
) {
  const index = referenceIndex(objects);
  const data = ade(object),
    agent = index.get(String(data?.sourceId));
  const run = runs(ade(agent))[String(data?.runId)];
  if (
    !agent ||
    !run ||
    run.output !== object.id ||
    !Array.isArray(run.illustrations)
  )
    return;
  for (const input of run.illustrations) {
    const source =
      input.canvas === session.canvasId ? index.get(input.id) : undefined;
    if (source && imageUrl(source)) return source;
  }
}
export function ContactSheet({
  objects,
  session,
  object,
  set,
  active,
}: {
  objects: CanvasObject[];
  session: DocumentSession;
  object: CanvasObject;
  set: Manifest;
  active: boolean;
}) {
  const { items, picked } = collection(objects, object, set);
  const visible = items.filter((o): o is CanvasObject => !!o);
  return (
    <article className="ade-contact-sheet">
      <strong>{set.title}</strong>
      {visible.length ? (
        <div>
          {visible.slice(0, 4).map((o) => (
            <figure key={o.id} data-picked={picked === o}>
              <Photo item={o} session={session} active={active} />
            </figure>
          ))}
        </div>
      ) : null}
      <small>
        {picked?.title ??
          (visible.length === set.variants.length
            ? set.variants.length + "개 시안"
            : visible.length + " / " + set.variants.length + " 연결")}
      </small>
    </article>
  );
}

export default function ImageSet({
  props,
  set,
}: {
  props: SurfaceProps;
  set: Manifest;
}) {
  const { session, object, objects, active, readOnly } = props;
  const { busy, run, cancel } = useOperation(props);
  const input = useRef<HTMLInputElement>(null);
  const chosen = useRef<(HTMLButtonElement | null)[]>([]);
  const [draft, choose] = useState("");
  const [note, write] = useState("");
  const { items, missing, picked } = collection(objects, object, set);
  const selectedIndex = items.findIndex(
    (o) => o && o.id === (draft || picked?.id),
  );
  const visible = items.filter((o): o is CanvasObject => !!o);
  const selected = items[selectedIndex];
  const stale = useOutdated(objects, object, active);
  const original = candidates(session, object, objects);
  function select(i: number) {
    const o = visible[i];
    if (!o || busy) return;
    choose(o.id);
    chosen.current[i]?.focus();
  }
  const importFiles = (files: File[]) => {
    if (!files.length) return;
    void run(async (signal) => {
      await importSet(props, files, signal);
    });
  };
  const confirm = () =>
    selected &&
    run(async (signal) => {
      await selectImage(props, selected, note, signal);
      write("");
      choose("");
    });
  const changed = !!selected && selected.id !== picked?.id;
  const prompt = set.variants[selectedIndex]?.prompt;
  return (
    <section className="ade-image-set">
      <strong>{set.title}</strong>
      {visible.length ? (
        <div
          className="ade-image-options"
          role="radiogroup"
          aria-label="시안 비교"
          onKeyDown={(e) => {
            const at = visible.findIndex((o) => o.id === selected?.id);
            const next =
              e.key === "ArrowRight" || e.key === "ArrowDown"
                ? (at + 1) % visible.length
                : e.key === "ArrowLeft" || e.key === "ArrowUp"
                  ? (Math.max(0, at) - 1 + visible.length) % visible.length
                  : e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? visible.length - 1
                      : null;
            if (next !== null) {
              e.preventDefault();
              e.stopPropagation();
              select(next);
            }
          }}
        >
          {original && stale && !stale.length ? (
            <figure className="ade-image-original">
              <Photo session={session} item={original} active={active} />
              <figcaption>원본</figcaption>
            </figure>
          ) : null}
          {visible.map((item, i) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={selected === item}
              tabIndex={(selected ? selected === item : i === 0) ? 0 : -1}
              aria-label={item.title}
              disabled={busy}
              ref={(node) => {
                chosen.current[i] = node;
              }}
              onClick={() => select(i)}
            >
              <Photo session={session} item={item} active={active} />
              <span>
                {item === picked ? (
                  <Check size={13} aria-label="채택됨" />
                ) : null}
                {item.title}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {missing.length ? (
        <div className="ade-image-missing">
          <p>{missing.map((v) => v.title).join(" · ")}</p>
          <input
            type="file"
            ref={input}
            multiple
            hidden
            accept="image/png,image/jpeg,image/webp"
            aria-label="응답 이미지 파일"
            disabled={readOnly || busy}
            onChange={(e) => {
              importFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          {!readOnly && !busy ? (
            <button
              className="ade-primary"
              onClick={() => input.current?.click()}
            >
              <Images size={16} />
              이미지 {missing.length}장 연결
            </button>
          ) : null}
        </div>
      ) : null}
      {busy ? (
        <button onClick={cancel}>
          <Square size={14} />
          중단
        </button>
      ) : null}
      {selected && !busy ? (
        <div className="ade-image-actions">
          {!changed && prompt ? (
            <details>
              <summary>생성 지시문</summary>
              <p>{prompt}</p>
            </details>
          ) : null}
          {changed && !readOnly ? (
            <>
              <input
                aria-label="시안 선택 이유"
                placeholder="선택 이유"
                value={note}
                maxLength={1200}
                onChange={(e) => write(e.target.value)}
              />
              <button
                className="ade-primary"
                disabled={!stale || !!stale.length}
                onClick={() => void confirm()}
              >
                <Check size={14} />이 시안 채택
              </button>
            </>
          ) : null}
          <button
            type="button"
            aria-label="이미지 열기"
            title="이미지 열기"
            onClick={() => revealObject(selected.id, false, true)}
          >
            <ArrowUpRight size={16} />
          </button>
        </div>
      ) : null}
      {changed && prompt ? (
        <details>
          <summary>생성 지시문</summary>
          <p>{prompt}</p>
        </details>
      ) : null}
    </section>
  );
}
