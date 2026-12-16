import { useState } from "react";
import { Check, X, Settings2 } from "lucide-react";
import type { DocumentSession, CanvasObject } from "../../document";
import EditorMenu from "../../EditorMenu";
import {
  canonical,
  commit,
  current,
  configure,
  ade,
  errorText,
} from "../model";
import { parameters } from "./contracts";

type Target = { session: DocumentSession; object: CanvasObject };
type Props = Target & { close: () => void; report?: (message: string) => void };
const fields = {
  value: "값",
  min: "최솟값",
  max: "최댓값",
  step: "간격",
  unit: "단위",
};
const range = ["min", "max", "step", "unit"] as const;
const all = ["value", "unit", "min", "max", "step"] as const;

export function ParameterSettings({ session, object, close, report }: Props) {
  const [original] = useState(() => ade(object));
  const [error, fail] = useState("");
  const message = report ?? fail;
  const parsed = parameters.safeParse(original);
  const p = parsed.success ? parsed.data : parameters.parse({});
  return (
    <form
      className="signal-settings"
      onInput={() => {
        if (error) fail("");
      }}
      onSubmit={(e) => {
        e.preventDefault();
        const raw = new FormData(e.currentTarget);
        const next = parameters.safeParse({
          min: Number(raw.get("min")),
          max: Number(raw.get("max")),
          step: Number(raw.get("step")),
          unit: raw.get("unit"),
          value: report ? p.value : Number(raw.get("value")),
        });
        if (!next.success) {
          message("값이 범위 안에 있고 간격에 맞는지 확인하세요.");
          return;
        }
        try {
          if (
            canonical(original) !== canonical(ade(current(session, object.id)))
          )
            throw Error("편집 중 값이 변경되었습니다. 설정을 다시 여세요.");
          if (!parsed.success || canonical(p) !== canonical(next.data))
            commit(session, [], () => configure(session, object.id, next.data));
          message("");
          close();
        } catch (reason) {
          message(errorText(reason));
        }
      }}
    >
      {(report ? range : all).map((name) => (
        <label key={name}>
          {fields[name]}
          <input
            type={name === "unit" ? "text" : "number"}
            name={name}
            step={name === "unit" ? undefined : "any"}
            maxLength={name === "unit" ? 16 : undefined}
            required={name !== "unit"}
            defaultValue={p[name]}
            data-menu-autofocus={name === "value" ? "" : undefined}
          />
        </label>
      ))}
      {error && <p role="alert">{error}</p>}
      <div>
        <button
          type="button"
          aria-label="설정 닫기"
          title="닫기"
          onClick={close}
        >
          <X size={16} />
        </button>
        <button
          type="submit"
          aria-label="적용"
          title="적용"
          className="ade-primary"
        >
          <Check size={16} />
        </button>
      </div>
    </form>
  );
}
export function ParameterMenu(props: Target) {
  const [open, setOpen] = useState(false);
  return (
    <EditorMenu
      label="값과 범위"
      icon={<Settings2 size={16} />}
      compact
      width={272}
      panelClassName="ade-parameter-menu"
      onOpenChange={setOpen}
    >
      {(close) =>
        open ? <ParameterSettings {...props} close={close} /> : null
      }
    </EditorMenu>
  );
}
