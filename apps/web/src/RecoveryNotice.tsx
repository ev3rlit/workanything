import type { DocumentSession, SessionStatus } from "./document";

export default function RecoveryNotice({
  session,
  state,
  onExport,
}: {
  session: DocumentSession;
  state: SessionStatus;
  onExport: (value: unknown, name: string) => void;
}) {
  if (!state.recovery.length) return null;
  const count = state.recovery.reduce(
    (sum, record) => sum + record.objects.length,
    0,
  );
  return (
    <details className="recovery-notice" aria-label="이 기기의 복구 사본">
      <summary>
        동기화 중 삭제·종류 변경된 오브젝트 {count}개 · 이 기기의 사본 확인
      </summary>
      <p>
        다른 변경과 병합하면서 삭제되거나 종류가 바뀐 오브젝트의 이전 상태를
        보관했습니다. 오프라인 편집 내용이 포함될 수 있습니다. 사본을 확인하고
        필요한 내용을 가져오기로 복구하세요. 최근 20개 복구 묶음을 보관합니다.
      </p>
      {state.recovery.map((record) => (
        <div className="button-row" key={record.id}>
          <span>
            {record.observedAt} · {record.objects.length}개 ·{" "}
            {record.reason === "kind-changed" ? "종류 변경 전" : "삭제 전"}
          </span>
          <button
            onClick={() =>
              onExport(
                {
                  schemaVersion: 1,
                  canvasId: session.canvasId,
                  title: "변경 전 기기 사본",
                  objects: record.objects,
                },
                `recovery-${record.id}.wa.json`,
              )
            }
          >
            기기 사본 내보내기
          </button>
        </div>
      ))}
      <button className="secondary" onClick={session.clearRecovery}>
        이 기기의 사본 기록 지우기
      </button>
      {state.localError ? (
        <p role="alert">
          기기 저장 오류가 있습니다. 이 화면을 닫기 전에 사본을 내보내세요.
        </p>
      ) : null}
    </details>
  );
}
