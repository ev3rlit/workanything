import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import { updatePreferences, useDevicePreferences } from "./preferences";
import "./preferences.css";

const viewOptions = [
  ["grid", "그리드 표시"],
  ["snap", "그리드 스냅"],
  ["highContrast", "고대비"],
  ["reduceMotion", "동작 줄이기"],
] as const;

export function ViewPreferences() {
  const { values, error } = useDevicePreferences();
  return (
    <details className="view-preferences">
      <summary>화면 설정</summary>
      <div role="group" aria-label="화면 설정">
        {viewOptions.map(([key, label]) => (
          <button
            key={key}
            aria-pressed={values[key]}
            onClick={() => updatePreferences({ [key]: !values[key] })}
          >
            {label}
            {values[key] ? <Check className="menu-check" size={15} /> : null}
          </button>
        ))}
        {error ? <p role="alert">{error}</p> : null}
      </div>
    </details>
  );
}

type Shortcut = { action: string; keys: string[][] };
function ShortcutList({ items }: { items: Shortcut[] }) {
  return (
    <dl className="shortcut-list">
      {items.map(({ action, keys }) => (
        <div className="shortcut-row" key={action}>
          <dt>{action}</dt>
          <dd>
            {keys.map((chord, index) => (
              <span className="shortcut-alternative" key={index}>
                {index > 0 ? (
                  <span className="shortcut-separator">/</span>
                ) : null}
                <span className="shortcut-chord">
                  {chord.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </span>
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function KeyboardShortcuts({
  onClose,
}: {
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const mac =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? "⌘" : "Ctrl";
  const alt = mac ? "⌥" : "Alt";
  useEffect(() => {
    const dialog = ref.current;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="device-settings"
      aria-labelledby={titleId}
      onCancel={onClose}
      onClose={onClose}
    >
      <header>
        <h2 id={titleId}>단축키</h2>
        <button
          aria-label="단축키 닫기"
          title="닫기 (Esc)"
          onClick={onClose}
          autoFocus
        >
          <X size={18} />
        </button>
      </header>
      <div className="shortcut-content">
        <section aria-label="캔버스 단축키">
          <h3>캔버스</h3>
          <ShortcutList
            items={[
              { action: "선택 / 이동 도구", keys: [["V"], ["H"]] },
              {
                action: "포스트잇 / 텍스트 / 사각형",
                keys: [["N"], ["T"], ["R"]],
              },
              { action: "펜", keys: [["P"]] },
              {
                action: "빈 곳에서 빠른 생성",
                keys: [["더블클릭"], ["Enter"]],
              },
              { action: "캔버스 이동", keys: [["Space", "드래그"]] },
              { action: "오브젝트 이동", keys: [[mod, "드래그"]] },
              { action: "전체 보기", keys: [["F"]] },
              { action: "명령 검색", keys: [[mod, "K"]] },
              { action: "도구 숨기기 / 표시", keys: [[mod, "\\"]] },
              {
                action: "선택 이동 / 크게 이동",
                keys: [["방향키"], ["Shift", "방향키"]],
              },
              { action: "선택 추가·제외", keys: [["Shift", "클릭"]] },
              { action: "스냅 해제", keys: [[alt, "드래그"]] },
              { action: "내용 조작 / 종료", keys: [["Enter"], ["Esc"]] },
              {
                action: "모두 선택 / 복제 / 묶기",
                keys: [
                  [mod, "A"],
                  [mod, "D"],
                  [mod, "G"],
                ],
              },
              {
                action: "실행 취소 / 다시 실행",
                keys: [
                  [mod, "Z"],
                  [mod, "Shift", "Z"],
                ],
              },
              { action: "삭제", keys: [["Delete"], ["Backspace"]] },
              { action: "단축키 열기", keys: [["?"]] },
            ]}
          />
        </section>
        <section aria-label="레이어 단축키">
          <h3>레이어</h3>
          <ShortcutList
            items={[
              { action: "초점 이동", keys: [["↑", "↓"], ["Home"], ["End"]] },
              { action: "선택 / 캔버스로 복귀", keys: [["Space"], ["Enter"]] },
            ]}
          />
        </section>
        <section aria-label="HTML 단축키">
          <h3>HTML</h3>
          <ShortcutList
            items={[{ action: "내부 조작 종료", keys: [["Esc × 2"]] }]}
          />
        </section>
      </div>
    </dialog>,
    document.body,
  );
}
