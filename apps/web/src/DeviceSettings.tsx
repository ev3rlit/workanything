import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import {
  DEFAULT_PREFERENCES,
  updatePreferences,
  useDevicePreferences,
} from "./preferences";
import "./preferences.css";

export default function DeviceSettings({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { values, error } = useDevicePreferences();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="device-settings"
      aria-labelledby="device-settings-title"
      onCancel={onClose}
      onClose={onClose}
    >
      <header>
        <h2 id="device-settings-title">편집 설정과 단축키</h2>
        <button aria-label="편집 설정 닫기" onClick={onClose} autoFocus>
          <X size={18} />
        </button>
      </header>
      <p>
        이 브라우저·앱에 저장됩니다. 공유 문서와 다른 참여자의 설정은 바뀌지
        않습니다.
      </p>
      {error && <p role="alert">{error}</p>}
      <fieldset>
        <legend>이동과 화면</legend>
        <label>
          방향키 이동량 (px)
          <input
            type="number"
            min="0.1"
            max="1000"
            step="0.1"
            key={`n-${values.nudge}`}
            defaultValue={values.nudge}
            onBlur={(e) => {
              if (e.currentTarget.validity.valid && e.currentTarget.value)
                updatePreferences({ nudge: e.currentTarget.valueAsNumber });
              else e.currentTarget.value = String(values.nudge);
            }}
          />
        </label>
        <label>
          Shift 방향키 이동량 (px)
          <input
            type="number"
            min="0.1"
            max="1000"
            step="0.1"
            key={`l-${values.largeNudge}`}
            defaultValue={values.largeNudge}
            onBlur={(e) => {
              if (e.currentTarget.validity.valid && e.currentTarget.value)
                updatePreferences({
                  largeNudge: e.currentTarget.valueAsNumber,
                });
              else e.currentTarget.value = String(values.largeNudge);
            }}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={values.grid}
            onChange={(e) => updatePreferences({ grid: e.target.checked })}
          />
          그리드 표시
        </label>
        <label>
          <input
            type="checkbox"
            checked={values.snap}
            onChange={(e) => updatePreferences({ snap: e.target.checked })}
          />
          8px 그리드에 스냅
        </label>
        <label>
          <input
            type="checkbox"
            checked={values.highContrast}
            onChange={(e) =>
              updatePreferences({ highContrast: e.target.checked })
            }
          />
          편집 도구 고대비
        </label>
        <label>
          <input
            type="checkbox"
            checked={values.reduceMotion}
            onChange={(e) =>
              updatePreferences({ reduceMotion: e.target.checked })
            }
          />
          화면 전환 효과 줄이기
        </label>
      </fieldset>
      <section aria-labelledby="shortcut-heading">
        <h3 id="shortcut-heading">키보드로 편집하기</h3>
        <p>
          아래 단축키는 캔버스에 초점이 있을 때 사용합니다. 본문·입력창에서는
          해당 편집기의 키가 우선합니다. ⌘ 대신 Windows·Linux에서는 Ctrl을
          사용합니다.
        </p>
        <dl>
          <dt>V / H</dt>
          <dd>선택 도구 / 손 도구</dd>
          <dt>P</dt>
          <dd>펜 자유그리기 · Escape로 미확정 획 취소</dd>
          <dt>Space + 드래그</dt>
          <dd>캔버스 이동</dd>
          <dt>N / T / R</dt>
          <dd>포스트잇 / 텍스트 / 사각형 추가</dd>
          <dt>F</dt>
          <dd>전체 오브젝트에 맞추기</dd>
          <dt>방향키 / Shift 방향키</dt>
          <dd>설정한 거리만큼 선택 이동</dd>
          <dt>Shift 클릭</dt>
          <dd>선택에 추가하거나 제외</dd>
          <dt>Alt 드래그</dt>
          <dd>스냅을 잠시 해제</dd>
          <dt>Enter / Escape</dt>
          <dd>선택 본문 편집 / 편집 종료·선택 해제</dd>
          <dt>⌘ A / D / G</dt>
          <dd>모두 선택 / 복제 / 섹션으로 묶기</dd>
          <dt>⌘ Z / ⌘ Shift Z</dt>
          <dd>내 변경 취소 / 다시 실행</dd>
          <dt>Delete / Backspace</dt>
          <dd>선택 삭제</dd>
          <dt>?</dt>
          <dd>이 도움말 열기</dd>
          <dt>레이어 목록 방향키 / Home / End</dt>
          <dd>오브젝트 간 초점 이동</dd>
          <dt>레이어 목록 Space / Enter</dt>
          <dd>선택 전환 / 캔버스로 초점 이동</dd>
        </dl>
      </section>
      <footer>
        <button onClick={() => updatePreferences(DEFAULT_PREFERENCES)}>
          장치 설정 초기화
        </button>
        <button className="primary-button" onClick={onClose}>
          완료
        </button>
      </footer>
    </dialog>
  );
}
