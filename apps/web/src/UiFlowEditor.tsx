import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Link2, Trash2 } from "lucide-react";
import {
  brokenConnections,
  validateScreen,
  type UiAction,
  type UiElement,
  type UiInteraction,
  type UiScreen,
} from "./progressiveUi";
import { sameUiContext } from "./uiDraftApplication";
import "./ui-flow-editor.css";

export type UiFlowScreen = {
  objectId: string;
  title: string;
  screen: UiScreen;
};
export type UiFlowEditorProps = {
  screen: UiScreen;
  screens: readonly UiFlowScreen[];
  selectedElementId?: string;
  onSelectElement: (id: string) => void;
  onSelectScreen?: (objectId: string, elementId?: string) => void;
  onChange: (next: UiScreen) => void | Promise<void>;
  disabled?: boolean;
  privatePreview?: boolean;
};
type Form = {
  screenId: string;
  sourceId: string;
  editingId?: string;
  basis?: UiInteraction;
  action: UiAction["type"];
  targetId: string;
  stateKey: string;
  valueType: "string" | "number" | "boolean" | "null";
  value: string;
};
const actions: { value: UiAction["type"]; label: string }[] = [
  { value: "navigate", label: "화면으로 이동" },
  { value: "back", label: "뒤로 가기" },
  { value: "openOverlay", label: "모달 열기" },
  { value: "closeOverlay", label: "모달 닫기" },
  { value: "setMockState", label: "가상 상태 설정" },
  { value: "resetFlow", label: "흐름 초기화" },
];
const labelFor = (id: string, element?: UiElement) =>
  `${element?.type ?? "없는 요소"} · ${String(element?.props?.label ?? element?.props?.text ?? element?.props?.title ?? id)}`;
function formFor(
  screen: UiScreen,
  sourceId: string,
  interaction?: UiInteraction,
): Form {
  const definition = interaction?.action;
  const value = definition?.type === "setMockState" ? definition.value : "done";
  return {
    screenId: screen.screenId,
    sourceId,
    ...(interaction
      ? { editingId: interaction.id, basis: structuredClone(interaction) }
      : {}),
    action: definition?.type ?? "navigate",
    targetId:
      definition?.type === "navigate" || definition?.type === "openOverlay"
        ? definition.screenId
        : "",
    stateKey: definition?.type === "setMockState" ? definition.key : "status",
    valueType: value === null ? "null" : (typeof value as Form["valueType"]),
    value: value === null ? "" : String(value),
  };
}
export default function UiFlowEditor({
  screen,
  screens,
  selectedElementId,
  onSelectElement,
  onSelectScreen,
  onChange,
  disabled = false,
  privatePreview = false,
}: UiFlowEditorProps) {
  const [form, setForm] = useState(() => {
    const current = Object.values(screen.interactions ?? {}).filter(
      (interaction) =>
        interaction.elementId === selectedElementId &&
        interaction.event === "press",
    );
    return formFor(
      screen,
      selectedElementId ?? "",
      current.length === 1 ? current[0] : undefined,
    );
  });
  const [repairs, setRepairs] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(true),
    epoch = useRef(0),
    busyRef = useRef(false);
  const entries = new Map(
    screens.map((entry) => [entry.screen.screenId, entry]),
  );
  const currentEntry = entries.get(screen.screenId);
  entries.set(screen.screenId, {
    objectId: currentEntry?.objectId ?? screen.screenId,
    title: currentEntry?.title ?? "현재 UI 화면",
    screen,
  });
  const targets = [...entries.values()];
  const availableTargets = targets.filter(
    (entry) => !validateScreen(entry.screen).length,
  );
  const interactions = Object.values(screen.interactions ?? {});
  const sameSource = interactions.filter(
    (interaction) =>
      interaction.elementId === selectedElementId &&
      interaction.event === "press",
  );
  const formCurrent =
    form.screenId === screen.screenId &&
    form.sourceId === (selectedElementId ?? "");
  const stale =
    !!form.editingId &&
    !sameUiContext(form.basis, screen.interactions?.[form.editingId]);
  const sourceExists = !!screen.ui.elements[form.sourceId];
  const needsTarget =
    form.action === "navigate" || form.action === "openOverlay";
  const validTarget =
    !needsTarget ||
    availableTargets.some((entry) => entry.screen.screenId === form.targetId);
  const locked = disabled || busy;
  const warnings = brokenConnections(targets.map((entry) => entry.screen));
  const brokenHere = interactions.filter((interaction) => {
    const action = interaction.action;
    return (
      !screen.ui.elements[interaction.elementId] ||
      ((action.type === "navigate" || action.type === "openOverlay") &&
        !availableTargets.some(
          (target) => target.screen.screenId === action.screenId,
        ))
    );
  });
  useEffect(() => {
    active.current = true;
    epoch.current++;
    return () => {
      active.current = false;
      epoch.current++;
    };
  }, [screen.screenId]);
  useEffect(() => {
    if (formCurrent) return;
    const single = sameSource.length === 1 ? sameSource[0] : undefined;
    setForm(formFor(screen, selectedElementId ?? "", single));
    setError("");
    setNotice("");
  }, [screen.screenId, selectedElementId]);
  const update = (patch: Partial<Form>) => {
    setError("");
    setNotice("");
    setForm((previous) => ({ ...previous, ...patch }));
  };
  const change = async (next: UiScreen, done?: () => void) => {
    if (disabled || busyRef.current) return;
    const operation = epoch.current;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const errors = validateScreen(next);
      if (errors.length) throw Error(errors.join("\n"));
      await onChange(next);
      if (active.current && epoch.current === operation) {
        done?.();
        setNotice(
          privatePreview
            ? "개인 초안의 연결을 변경했습니다. 정식 화면 적용과 저장 상태는 별도입니다."
            : "현재 화면의 연결을 변경했습니다. 저장 상태는 상단에서 확인하세요.",
        );
      }
    } catch (failure) {
      if (active.current && epoch.current === operation)
        setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      busyRef.current = false;
      if (active.current && epoch.current === operation) setBusy(false);
    }
  };
  const save = () => {
    if (!formCurrent || !sourceExists || stale || !validTarget || locked)
      return;
    let definition: UiAction;
    try {
      if (needsTarget)
        definition = {
          type: form.action as "navigate" | "openOverlay",
          screenId: form.targetId,
        };
      else if (form.action === "setMockState") {
        let value: string | number | boolean | null = form.value;
        if (form.valueType === "number") {
          if (!form.value.trim() || !Number.isFinite(Number(form.value)))
            throw Error("가상 숫자 값을 확인하세요.");
          value = Number(form.value);
        } else if (form.valueType === "boolean") value = form.value === "true";
        else if (form.valueType === "null") value = null;
        definition = { type: "setMockState", key: form.stateKey, value };
      } else
        definition = {
          type: form.action as "back" | "closeOverlay" | "resetFlow",
        };
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      return;
    }
    const next = structuredClone(screen),
      id = form.editingId ?? `press-${crypto.randomUUID()}`;
    const interaction: UiInteraction = {
      id,
      elementId: form.sourceId,
      event: "press",
      action: definition,
    };
    next.interactions[id] = interaction;
    void change(next, () => setForm(formFor(next, form.sourceId, interaction)));
  };
  const edit = (interaction: UiInteraction) => {
    setForm(formFor(screen, interaction.elementId, interaction));
    setError("");
    setNotice("");
    onSelectElement(interaction.elementId);
  };
  return (
    <section className="ui-flow-editor" aria-label="UI 화면 연결">
      <h4>화면 연결</h4>
      <p className="fine-print">
        화면·출발 요소 → 누름(press) → 동작 → 목적 화면을 지정합니다. UI 모의
        동작이며 실제 서버·DB·기기를 실행하지 않습니다.
      </p>
      {privatePreview ? (
        <p className="fine-print">
          현재는 개인 초안의 연결입니다. 정식 화면 반영은 초안 적용에서 합니다.
        </p>
      ) : null}
      <label className="field-label">
        출발 화면
        <input
          aria-label="연결 출발 화면"
          readOnly
          value={currentEntry?.title ?? screen.screenId}
        />
      </label>
      <label className="field-label">
        출발 요소
        <select
          aria-label="연결 출발 요소"
          value={selectedElementId ?? ""}
          onChange={(event) => onSelectElement(event.target.value)}
        >
          <option value="">출발 요소를 선택하세요</option>
          {selectedElementId && !screen.ui.elements[selectedElementId] ? (
            <option value={selectedElementId} disabled>
              없는 요소 · {selectedElementId}
            </option>
          ) : null}
          {Object.entries(screen.ui.elements).map(([id, element]) => (
            <option key={id} value={id}>
              {labelFor(id, element)}
            </option>
          ))}
        </select>
      </label>
      <p className="ui-flow-route">
        {currentEntry?.title ?? "현재 화면"} /{" "}
        {labelFor(
          selectedElementId ?? "선택 전",
          screen.ui.elements[selectedElementId ?? ""],
        )}{" "}
        → press
      </p>
      <div className="ui-flow-edit-state">
        <span>
          {form.editingId
            ? "선택한 기존 연결을 수정합니다"
            : "새 연결을 추가합니다"}
        </span>
        {sameSource.length > 1 ? (
          <span>
            이 출발 요소에는 {sameSource.length}개 동작이 있습니다. 다른 연결은
            유지합니다.
          </span>
        ) : null}
        <button
          type="button"
          className="secondary"
          disabled={locked || !selectedElementId}
          onClick={() => setForm(formFor(screen, selectedElementId ?? ""))}
        >
          새 연결 추가
        </button>
      </div>
      <label className="field-label">
        이벤트
        <input aria-label="UI 연결 이벤트" readOnly value="누름 · press" />
      </label>
      <label className="field-label">
        클릭 동작
        <select
          aria-label="UI 연결 동작"
          value={form.action}
          disabled={locked}
          onChange={(event) =>
            update({ action: event.target.value as Form["action"] })
          }
        >
          {actions.map((action) => (
            <option key={action.value} value={action.value}>
              {action.label}
            </option>
          ))}
        </select>
      </label>
      {needsTarget ? (
        <label className="field-label">
          목적 화면
          <select
            aria-label="UI 연결 목적 화면"
            value={form.targetId}
            disabled={locked}
            onChange={(event) => update({ targetId: event.target.value })}
          >
            <option value="">목적 화면을 선택하세요</option>
            {form.targetId &&
            !targets.some(
              (entry) => entry.screen.screenId === form.targetId,
            ) ? (
              <option value={form.targetId} disabled>
                없거나 접근할 수 없는 화면 · {form.targetId}
              </option>
            ) : null}
            {targets.map((entry) => (
              <option
                key={entry.screen.screenId}
                value={entry.screen.screenId}
                disabled={!availableTargets.includes(entry)}
              >
                {entry.title || entry.screen.screenId}
                {!availableTargets.includes(entry) ? " · 복구 필요" : ""}
              </option>
            ))}
          </select>
        </label>
      ) : form.action === "setMockState" ? (
        <>
          <label className="field-label">
            상태 이름
            <input
              aria-label="UI 가상 상태 이름"
              value={form.stateKey}
              disabled={locked}
              onChange={(event) => update({ stateKey: event.target.value })}
            />
          </label>
          <label className="field-label">
            가상 값 형식
            <select
              aria-label="UI 가상 값 형식"
              value={form.valueType}
              disabled={locked}
              onChange={(event) =>
                update({
                  valueType: event.target.value as Form["valueType"],
                  value: event.target.value === "boolean" ? "true" : form.value,
                })
              }
            >
              <option value="string">문자열</option>
              <option value="number">숫자</option>
              <option value="boolean">참·거짓</option>
              <option value="null">null</option>
            </select>
          </label>
          {form.valueType === "boolean" ? (
            <label className="field-label">
              가상 값
              <select
                aria-label="UI 가상 값"
                disabled={locked}
                value={form.value}
                onChange={(event) => update({ value: event.target.value })}
              >
                <option value="true">true · 참</option>
                <option value="false">false · 거짓</option>
              </select>
            </label>
          ) : form.valueType !== "null" ? (
            <label className="field-label">
              가상 값
              <input
                aria-label="UI 가상 값"
                type={form.valueType === "number" ? "number" : "text"}
                value={form.value}
                disabled={locked}
                onChange={(event) => update({ value: event.target.value })}
              />
            </label>
          ) : (
            <p className="fine-print">null 값을 설정합니다.</p>
          )}
        </>
      ) : null}
      {stale ? (
        <div className="field-error" role="alert">
          편집 중 기존 연결이 바뀌었습니다. 입력은 보존했고 저장을 멈췄습니다.
          <button
            type="button"
            className="secondary"
            onClick={() => {
              const current =
                form.editingId && screen.interactions[form.editingId];
              setForm(
                formFor(screen, selectedElementId ?? "", current || undefined),
              );
            }}
          >
            현재 연결 다시 불러오기
          </button>
        </div>
      ) : null}
      <button
        type="button"
        disabled={
          locked || !formCurrent || !sourceExists || stale || !validTarget
        }
        onClick={save}
      >
        <Link2 size={14} />
        연결 저장
      </button>
      <label className="ui-flow-start">
        <input
          type="checkbox"
          checked={!!screen.start}
          disabled={locked}
          onChange={(event) => {
            const next = structuredClone(screen);
            next.start = event.target.checked;
            void change(next);
          }}
        />
        흐름의 시작 화면
      </label>
      <p className="fine-print">
        문서의 기본 시작 표시입니다. Play에서 고르는 시작 화면은 개인 시연
        상태이며 다른 화면의 표시를 자동 변경하지 않습니다.
        {targets.filter((entry) => entry.screen.start).length > 1
          ? " 여러 시작 표시가 있으므로 Play에서 시작점을 직접 확인하세요."
          : ""}
      </p>
      <h4>현재 화면의 연결 {interactions.length}개</h4>
      {!interactions.length ? (
        <p className="fine-print">
          아직 연결이 없습니다. 출발 요소와 동작을 선택하세요.
        </p>
      ) : (
        <ul className="ui-flow-connections">
          {interactions.map((interaction) => {
            const action = interaction.action,
              target =
                action.type === "navigate" || action.type === "openOverlay"
                  ? entries.get(action.screenId)
                  : undefined;
            const source = screen.ui.elements[interaction.elementId];
            const missingTarget =
              (action.type === "navigate" || action.type === "openOverlay") &&
              !availableTargets.some(
                (entry) => entry.screen.screenId === action.screenId,
              );
            return (
              <li key={interaction.id}>
                <strong>
                  {labelFor(interaction.elementId, source)} → press →{" "}
                  {actions.find((entry) => entry.value === action.type)
                    ?.label ?? action.type}
                </strong>
                {action.type === "navigate" || action.type === "openOverlay" ? (
                  <p>
                    {target?.title ??
                      `없거나 접근할 수 없는 화면 · ${action.screenId}`}
                  </p>
                ) : action.type === "setMockState" ? (
                  <p>
                    {action.key} = {JSON.stringify(action.value)}
                  </p>
                ) : null}
                {!source || missingTarget ? (
                  <p className="field-error">
                    {!source ? "출발 요소가 없습니다. " : ""}
                    {missingTarget
                      ? "목적 화면이 없거나 현재 범위에서 시연할 수 없습니다."
                      : ""}
                  </p>
                ) : null}
                <div className="ui-flow-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => onSelectElement(interaction.elementId)}
                  >
                    출발 요소 선택
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={locked}
                    onClick={() => edit(interaction)}
                  >
                    연결 수정
                  </button>
                  {target && onSelectScreen ? (
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => onSelectScreen(target.objectId)}
                    >
                      <ArrowUpRight size={13} />
                      목적 화면 선택
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="secondary"
                    aria-label={`${interaction.elementId} 연결 삭제`}
                    disabled={locked}
                    onClick={() => {
                      const next = structuredClone(screen);
                      delete next.interactions[interaction.id];
                      void change(next);
                    }}
                  >
                    <Trash2 size={13} />
                    삭제
                  </button>
                </div>
                {missingTarget ? (
                  <div className="ui-flow-repair">
                    <label className="field-label">
                      새 목적 화면
                      <select
                        aria-label={`${interaction.id} 복구할 목적 화면`}
                        value={repairs[interaction.id] ?? ""}
                        disabled={locked}
                        onChange={(event) =>
                          setRepairs((previous) => ({
                            ...previous,
                            [interaction.id]: event.target.value,
                          }))
                        }
                      >
                        <option value="">다시 연결할 화면 선택</option>
                        {availableTargets.map((entry) => (
                          <option
                            key={entry.screen.screenId}
                            value={entry.screen.screenId}
                          >
                            {entry.title || entry.screen.screenId}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="secondary"
                      disabled={
                        locked ||
                        !availableTargets.some(
                          (entry) =>
                            entry.screen.screenId === repairs[interaction.id],
                        )
                      }
                      onClick={() => {
                        if (
                          !availableTargets.some(
                            (entry) =>
                              entry.screen.screenId === repairs[interaction.id],
                          )
                        ) {
                          setError(
                            "복구할 목적 화면이 없어졌거나 현재 범위에서 접근할 수 없습니다. 다시 선택하세요.",
                          );
                          return;
                        }
                        const next = structuredClone(screen),
                          current = next.interactions[interaction.id];
                        if (
                          current.action.type === "navigate" ||
                          current.action.type === "openOverlay"
                        )
                          current.action.screenId = repairs[interaction.id];
                        void change(next);
                      }}
                    >
                      목적지 다시 연결
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {brokenHere.length ? (
        <button
          type="button"
          className="secondary"
          disabled={locked}
          onClick={() => {
            const next = structuredClone(screen);
            brokenHere.forEach(
              (interaction) => delete next.interactions[interaction.id],
            );
            void change(next);
          }}
        >
          현재 화면의 끊어진 연결 모두 제거 ({brokenHere.length}개)
        </button>
      ) : null}
      {warnings.length ? (
        <details>
          <summary>흐름의 누락 목적지 {warnings.length}개</summary>
          {targets.flatMap((entry) =>
            Object.values(entry.screen.interactions ?? {})
              .filter(
                (interaction) =>
                  (interaction.action.type === "navigate" ||
                    interaction.action.type === "openOverlay") &&
                  !entries.has(interaction.action.screenId),
              )
              .map((interaction) => (
                <div
                  className="ui-flow-other-warning"
                  key={`${entry.objectId}:${interaction.id}`}
                >
                  <p>
                    {entry.title} /{" "}
                    {labelFor(
                      interaction.elementId,
                      entry.screen.ui.elements[interaction.elementId],
                    )}{" "}
                    · 목적지 없음
                  </p>
                  {entry.screen.screenId !== screen.screenId &&
                  onSelectScreen ? (
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        onSelectScreen(entry.objectId, interaction.elementId)
                      }
                    >
                      이 화면 연결 수정
                    </button>
                  ) : (
                    <p className="fine-print">
                      해당 화면을 선택해 연결을 수정하거나 제거하세요.
                    </p>
                  )}
                </div>
              )),
          )}
        </details>
      ) : null}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="fine-print" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
