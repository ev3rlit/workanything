import { useRef, useState } from "react";
import { Link2, Monitor, RefreshCw, Unplug } from "lucide-react";
import type { SurfaceProps } from "../types";
import { errorText } from "../model";
import { Guard } from "../widgets";
import { registry, useDevices, type Device } from "./client";
import "./devices.css";

export function Pair({
  props,
  ready,
}: {
  props: SurfaceProps;
  ready?: (device: Device) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [pending, set] = useState(false);
  const store = registry(props.session);
  const submit = async () => {
    const input = field.current;
    if (pending || !input || props.readOnly) return;
    const key = input.value.trim();
    input.value = "";
    set(true);
    props.report("");
    try {
      const device = await store.pair(key, props.object.id);
      ready?.(device);
    } catch (e) {
      props.report(errorText(e));
      input.focus();
    } finally {
      set(false);
    }
  };
  return (
    <form
      className="ade-pair"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      autoComplete="off"
    >
      <input
        aria-label="연결 코드"
        placeholder="pair.txt의 연결 코드"
        ref={field}
        type="password"
        autoComplete="new-password"
        maxLength={320}
        required
        spellCheck={false}
        disabled={props.readOnly || pending}
        onPaste={(e) => e.stopPropagation()}
      />
      <button
        type="submit"
        title="기기 연결"
        aria-label="기기 연결"
        disabled={props.readOnly || pending}
      >
        <Link2 size={17} />
      </button>
    </form>
  );
}

export function Hosts({
  props,
  recover,
}: {
  props: SurfaceProps;
  recover: (device: Device) => Promise<void>;
}) {
  const devices = useDevices(props.session);
  const store = registry(props.session);
  return (
    <div
      className={"ade-body ade-host-list" + (devices.length ? "" : " empty")}
    >
      {devices.length ? (
        devices.map((device) => {
          const c = device.info;
          const types = [
            c.render ? "Blender" : "",
            c.simulation ? "낙하 실험" : "",
            c.images ? "ComfyUI" : "",
          ].filter(Boolean);
          return (
            <div className="ade-host" key={c.device}>
              <Monitor size={22} strokeWidth={1.5} />
              <div>
                <strong>{c.name}</strong>
                <small>{types.join(" · ")}</small>
              </div>
              <small>
                {c.busy}/{c.slots}
                {c.pending ? " · 대기 " + c.pending : ""}
              </small>
              <Guard
                report={props.report}
                disabled={props.readOnly}
                run={() => recover(device)}
                title={c.name + " 대기열 불러오기"}
              >
                이력
              </Guard>
              <Guard
                report={props.report}
                disabled={props.readOnly}
                title={c.name + " 새로 고침"}
                run={() => store.refresh(device)}
              >
                <RefreshCw size={14} />
              </Guard>
              <button
                aria-label={c.name + " 연결 해제"}
                title="연결 해제"
                onClick={() => store.remove(c.device)}
              >
                <Unplug size={15} />
              </button>
            </div>
          );
        })
      ) : (
        <Monitor size={32} strokeWidth={1.4} />
      )}
      <Pair props={props} />
    </div>
  );
}
