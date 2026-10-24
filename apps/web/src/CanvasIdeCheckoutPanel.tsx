import {
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import parseDiff from "parse-diff";
import type { CanvasObject, DocumentSession } from "./document";
import { EditorActivity } from "./EditorActivity";
import { downloadFile } from "./importExport";
import { desktopPersonalCall, hasDesktopPersonalStore } from "./personalStore";
import { readIdeFile, validIdePath } from "./canvasIde";
import {
  base64Bytes,
  checkoutManagedFiles,
  reviewCurrent,
  utf8Checkout,
  type CheckoutBytes,
  type CheckoutReview,
} from "./canvasIdeCheckout";
import { checkoutStore } from "./canvasIdeCheckoutStore";
import "./canvas-ide-checkout.css";

function SnapshotPane({
  title,
  value,
  name,
  binary = false,
}: {
  title: string;
  value: CheckoutBytes;
  name: string;
  binary?: boolean;
}) {
  const preview = useMemo(() => {
    const bytes = base64Bytes(value.base64),
      text = utf8Checkout(bytes);
    return !binary && text !== undefined && !text.includes("\0")
      ? { text: text.slice(0, 131072), limited: text.length > 131072 }
      : {
          text: [...bytes.subarray(0, 256)]
            .map((byte) => byte.toString(16).padStart(2, "0"))
            .join(" "),
          limited: bytes.length > 256,
        };
  }, [value.base64, binary]);
  return (
    <section className="checkout-source">
      <strong>{title}</strong>
      <p>
        {value.bytes.toLocaleString()} bytes · SHA-256{" "}
        <code>{value.sha256}</code>
      </p>
      <textarea
        aria-label={`${title} 원문`}
        readOnly
        value={preview.text}
        spellCheck={false}
      />
      {preview.limited ? (
        <p>
          화면은 원문의 일부만 표시합니다. 전체 바이트는 내려받아 확인할 수
          있습니다.
        </p>
      ) : null}
      <button
        className="secondary"
        onClick={() =>
          downloadFile(
            new Uint8Array(base64Bytes(value.base64)).buffer,
            name,
            "application/octet-stream",
          )
        }
      >
        이 원문 전체 내려받기
      </button>
    </section>
  );
}
function Review({
  review,
  session,
  selected,
  onSelect,
  onRemove,
  current,
}: {
  review: CheckoutReview;
  session: DocumentSession;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  onRemove: () => void;
  current: boolean;
}) {
  const same = review.disk?.sha256 === review.source.sha256;
  return (
    <details className="checkout-review" open>
      <summary>
        <input
          type="checkbox"
          aria-label={`${review.targetPath} 반영 선택`}
          checked={selected}
          disabled={(!current || same || !session.editable) && !selected}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => onSelect(event.target.checked)}
        />
        {review.source.path} → {review.targetPath}
        {!current
          ? " · 원문/연결 변경"
          : same
            ? " · 같은 바이트"
            : " · 검토한 스냅샷"}
      </summary>
      <p>
        file ID <code>{review.source.fileId}</code> ·{" "}
        {review.binding.workspaceId} · 기기 인스턴스{" "}
        {review.binding.hostId.slice(0, 12)}
      </p>
      <p>
        {review.git.branchHeader} · HEAD {review.git.head ?? "커밋 없음"} ·{" "}
        {new Date(review.preparedAt).toLocaleString("ko")}
      </p>
      {review.createOnly ? (
        <p>
          새 파일 생성 전용입니다. 같은 경로가 이미 있거나 다른 앱이 먼저 만들면
          덮어쓰지 않고 실패합니다.
        </p>
      ) : null}
      <div className="checkout-sources">
        {review.disk ? (
          <SnapshotPane
            title="검토 당시 checkout"
            value={review.disk}
            name={`${review.targetPath.split("/").pop()}.checkout-original`}
          />
        ) : (
          <p>기존 파일의 덮어쓰기를 승인하지 않았습니다.</p>
        )}
        <SnapshotPane
          title="검토 당시 관리형"
          value={review.source}
          binary={review.source.encoding === "binary"}
          name={`${review.source.path.split("/").pop()}.managed-original`}
        />
      </div>
      <button className="secondary" onClick={onRemove}>
        이 검토 원문 기록만 비우기
      </button>
    </details>
  );
}
export default function CanvasIdeCheckoutPanel({
  session,
  object,
}: {
  session: DocumentSession;
  object: CanvasObject;
}) {
  const active = useContext(EditorActivity),
    client = useMemo(
      () => checkoutStore(session, object.id),
      [session, object.id],
    ),
    state = useSyncExternalStore(client.subscribe, client.snapshot),
    documentState = useSyncExternalStore(session.subscribe, session.snapshot);
  const [workspaceId, setWorkspaceId] = useState("main"),
    [path, setPath] = useState(""),
    [localPath, setLocalPath] = useState(""),
    [managedPath, setManagedPath] = useState(""),
    [encoding, setEncoding] = useState<"utf-8" | "binary">("utf-8"),
    [fileId, setFileId] = useState(""),
    [targetPath, setTargetPath] = useState(""),
    [createOnly, setCreateOnly] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [base, setBase] = useState(""),
    [head, setHead] = useState("HEAD");
  useEffect(() => client.acquire(), [client]);
  useEffect(() => {
    if (!active || !session.editable)
      client.disconnect(
        "이 보기가 비활성이거나 문서 권한이 바뀌었습니다. 원문과 영수증은 개인 복구 기록에 남습니다.",
      );
  }, [
    client,
    active,
    session.editable,
    documentState.role,
    documentState.connection,
  ]);
  const files = checkoutManagedFiles(documentState.objects, object.id),
    selectedFile = files.find((file) => file.id === fileId),
    ready =
      state.connected && state.binding?.hostId === state.capabilities?.hostId;
  const execute = async (operation: () => Promise<unknown>) => {
    if (state.busy) {
      setError(
        "기기의 이전 요청을 확인한 뒤 실행하세요. 연결 중지로 다음 파일 반영을 멈출 수 있습니다.",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "요청을 완료하지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  };
  const read = async (value: string) => {
    const disk = await client.readDisk(value);
    setPath(value);
    setManagedPath(value);
    setTargetPath(value);
    setEncoding(
      disk.text !== undefined && !disk.text.includes("\0") ? "utf-8" : "binary",
    );
  };
  const parsed = useMemo(() => {
    try {
      if (state.git?.view !== "diff")
        return { files: [], error: "", truncated: false };
      const input = parseDiff(state.git.output);
      let remaining = 3000,
        truncated = input.length > 100;
      const files = input.slice(0, 100).map((file) => ({
        ...file,
        chunks: file.chunks
          .slice(0, 100)
          .map((chunk) => {
            const changes = chunk.changes.slice(0, Math.max(0, remaining));
            remaining -= changes.length;
            if (changes.length < chunk.changes.length) truncated = true;
            return { ...chunk, changes };
          })
          .filter((chunk) => chunk.changes.length > 0),
      }));
      return { files, error: "", truncated };
    } catch {
      return {
        files: [],
        error: "패치를 해석하지 못했습니다. 고정 원문은 아래에서 보존합니다.",
        truncated: false,
      };
    }
  }, [state.git]);
  const selectedCurrent =
    selected.length > 0 &&
    selected.every((id) => {
      const review = state.reviews.find((item) => item.id === id);
      return (
        review && state.binding && reviewCurrent(session, state.binding, review)
      );
    });
  return (
    <section
      className="ide-checkout-panel"
      aria-label="개인 Git checkout 비교 및 반영"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <h3>개인 checkout과 비교</h3>
      <p>
        관리형 파일이 이 프로젝트의 정본입니다. 승인한 내 기기의 별도 폴더를
        직접 선택해 가져오거나, 검토한 파일만 반영합니다. 로그인·서버·기기
        전환으로 자동 연결하지 않습니다.
      </p>
      <div className="checkout-actions">
        {hasDesktopPersonalStore() ? (
          <button
            className="secondary"
            onClick={() =>
              void execute(() => desktopPersonalCall("openRuntimeSettings"))
            }
          >
            기기 실행 설정 열기
          </button>
        ) : null}
        <button
          className="secondary"
          disabled={busy || !active || !session.editable}
          onClick={() => void execute(() => client.connect())}
        >
          {state.connected ? "기기 연결 다시 확인" : "기기 owner 확인·연결"}
        </button>
        <button
          className="secondary"
          disabled={!state.connected}
          onClick={() => client.disconnect()}
        >
          패널 기기 접근 중지
        </button>
        <button
          className="secondary"
          onClick={() => {
            try {
              downloadFile(
                JSON.stringify(
                  state.storageBlocked
                    ? client.exportOriginalPrivate()
                    : client.exportPrivate(),
                  null,
                  2,
                ),
                "checkout-review-private.json",
                "application/json",
              );
            } catch (failure) {
              setError(String(failure));
            }
          }}
        >
          개인 검토·영수증 내보내기
        </button>
      </div>
      <p role="status">{state.message}</p>
      {state.binding ? (
        <p>
          이전/현재 폴더 ID <code>{state.binding.workspaceId}</code> · 실행
          인스턴스 <code>{state.binding.hostId}</code> · 연결 전 파일 접근 없음
        </p>
      ) : null}
      {error || state.error ? (
        <p role="alert" className="field-error">
          {error || state.error}
        </p>
      ) : null}
      {state.storageBlocked ? (
        <div className="checkout-storage-error">
          <p>
            개인 복구 기록을 읽거나 저장하지 못해 파일 반영을 중지했습니다. 손상
            원본은 덮어쓰지 않습니다.
          </p>
          <button
            className="secondary"
            onClick={() => void execute(() => client.retryStorage())}
          >
            개인 기록 다시 확인
          </button>
        </div>
      ) : null}
      {state.connected ? (
        <>
          <div className="checkout-actions">
            <label>
              연결된 작업 공간
              <select
                aria-label="checkout 작업 공간"
                value={workspaceId}
                onChange={(event) => setWorkspaceId(event.target.value)}
              >
                <option value="main">main</option>
                {state.workspaces
                  .filter((id) => id !== "main")
                  .map((id) => (
                    <option key={id}>{id}</option>
                  ))}
              </select>
            </label>
            <button
              className="secondary"
              disabled={busy || !state.workspaces.includes(workspaceId)}
              onClick={() =>
                void execute(() => client.selectWorkspace(workspaceId))
              }
            >
              이 폴더 명시적으로 열기
            </button>
          </div>
          <details>
            <summary>다른 승인된 checkout 또는 기존 worktree 폴더 연결</summary>
            <label>
              폴더 ID
              <input
                aria-label="새 checkout 작업 공간 ID"
                value={workspaceId}
                onChange={(event) => setWorkspaceId(event.target.value)}
              />
            </label>
            <label>
              내 기기의 승인된 폴더
              <input
                aria-label="checkout 기기 폴더 경로"
                value={localPath}
                onChange={(event) => setLocalPath(event.target.value)}
                autoComplete="off"
                placeholder="기기에서 승인한 root 안의 폴더"
              />
            </label>
            <button
              className="secondary"
              disabled={busy || !localPath || !workspaceId}
              onClick={() =>
                void execute(async () => {
                  await client.attachWorkspace(workspaceId, localPath);
                  setLocalPath("");
                })
              }
            >
              이 폴더 연결하고 열기
            </button>
            <p>
              절대 경로는 이 요청에만 사용하고 공유 문서·배치·개인 연결 기록에
              저장하지 않습니다. branch/worktree
              생성·checkout·reset·stash·commit은 수행하지 않습니다. 다른 기존
              worktree는 폴더를 별도로 연결해 선택합니다.
            </p>
          </details>
          {ready ? (
            <>
              <div className="checkout-actions">
                <strong>
                  폴더 <code>{state.directory || "/"}</code>
                </strong>
                <button
                  className="secondary"
                  disabled={busy || !state.directory}
                  onClick={() =>
                    void execute(() =>
                      client.list(
                        state.directory.split("/").slice(0, -1).join("/"),
                      ),
                    )
                  }
                >
                  상위 폴더
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    void execute(() => client.list(state.directory))
                  }
                >
                  현재 폴더 다시 읽기
                </button>
              </div>
              <nav className="checkout-tree" aria-label="checkout 파일 탐색">
                {state.entries.map((entry) => {
                  const target = state.directory
                    ? `${state.directory}/${entry.name}`
                    : entry.name;
                  return (
                    <button
                      key={entry.name}
                      className="secondary"
                      disabled={busy || entry.symlink || !validIdePath(target)}
                      onClick={() =>
                        void execute(() =>
                          entry.directory ? client.list(target) : read(target),
                        )
                      }
                    >
                      {entry.directory ? "폴더 · " : "파일 · "}
                      {entry.name}
                      {entry.symlink ? " · 심볼릭 링크 선택 미지원" : ""}
                    </button>
                  );
                })}
              </nav>
              <div className="checkout-actions">
                <input
                  aria-label="checkout 상대 파일 경로"
                  value={path}
                  onChange={(event) => setPath(event.target.value)}
                  placeholder="src/main.js"
                />
                <button
                  className="secondary"
                  disabled={busy || !path}
                  onClick={() => void execute(() => read(path))}
                >
                  이 파일 명시적으로 읽기
                </button>
              </div>
              {state.disk ? (
                <details open>
                  <summary>선택한 checkout 원문 · {state.disk.path}</summary>
                  <SnapshotPane
                    title="최근 명시적으로 읽은 checkout"
                    value={state.disk}
                    name={state.disk.path.split("/").pop() ?? "checkout-source"}
                  />
                  <div className="checkout-actions">
                    <label>
                      관리형 사본 경로
                      <input
                        aria-label="checkout 가져올 관리형 경로"
                        value={managedPath}
                        onChange={(event) => setManagedPath(event.target.value)}
                      />
                    </label>
                    <select
                      aria-label="checkout 가져오기 인코딩"
                      value={encoding}
                      onChange={(event) =>
                        setEncoding(event.target.value as "utf-8" | "binary")
                      }
                    >
                      <option value="utf-8">UTF-8 원문</option>
                      <option value="binary">바이너리 원문</option>
                    </select>
                    <button
                      className="secondary"
                      disabled={busy || !session.editable || !managedPath}
                      onClick={() =>
                        void execute(() =>
                          client.importDisk(managedPath, encoding),
                        )
                      }
                    >
                      선택 파일을 새 관리형 사본으로 가져오기
                    </button>
                  </div>
                  <p>
                    현재 개인/팀 문서에 새 file ID로 저장합니다. 기존 관리형
                    경로가 있으면 거부하며 원래 checkout 파일을 바꾸지 않습니다.
                  </p>
                </details>
              ) : null}
              <details>
                <summary>Git HEAD·브랜치·작업 상태·diff 조회</summary>
                <div className="checkout-actions">
                  {(["status", "branches", "log"] as const).map((view) => (
                    <button
                      className="secondary"
                      key={view}
                      disabled={busy}
                      onClick={() => void execute(() => client.git(view))}
                    >
                      {
                        {
                          status: "현재 상태·HEAD",
                          branches: "브랜치 목록",
                          log: "커밋 이력",
                        }[view]
                      }
                    </button>
                  ))}
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void execute(() =>
                        client.git("diff", {
                          target: "worktree",
                          base: "HEAD",
                        }),
                      )
                    }
                  >
                    HEAD ↔ 현재 worktree diff
                  </button>
                </div>
                <div className="checkout-actions">
                  <label>
                    기준 commit
                    <input
                      aria-label="checkout diff 기준 commit"
                      value={base}
                      onChange={(event) => setBase(event.target.value)}
                      placeholder="commit SHA"
                    />
                  </label>
                  <label>
                    대상 commit
                    <input
                      aria-label="checkout diff 대상 commit"
                      value={head}
                      onChange={(event) => setHead(event.target.value)}
                    />
                  </label>
                  <button
                    className="secondary"
                    disabled={busy || !base}
                    onClick={() =>
                      void execute(() =>
                        client.git("diff", { target: "commits", base, head }),
                      )
                    }
                  >
                    고정 commit diff 읽기
                  </button>
                </div>
                {state.git ? (
                  <>
                    <p>
                      읽기 전용 {state.git.view} · 관찰 HEAD{" "}
                      <code>{state.git.observedHead ?? "커밋 없음"}</code> ·{" "}
                      {new Date(
                        state.git.capturedAtUnixSeconds * 1000,
                      ).toLocaleString("ko")}
                      {state.git.truncated ? " · 일부 원문" : ""}
                    </p>
                    {parsed.error ? <p>{parsed.error}</p> : null}
                    {parsed.truncated ? (
                      <p>
                        패치 화면은 100파일·3,000행까지 표시합니다. 고정 조회
                        원문은 보존됩니다.
                      </p>
                    ) : null}
                    {parsed.files.slice(0, 100).map((file, index) => (
                      <details key={index} open>
                        <summary>
                          {file.to ?? file.from} · +{file.additions} −
                          {file.deletions}
                        </summary>
                        {file.chunks.slice(0, 100).map((chunk, i) => (
                          <pre key={i} className="checkout-patch">
                            {chunk.content +
                              "\n" +
                              chunk.changes
                                .slice(0, 500)
                                .map((change) => change.content)
                                .join("\n")}
                          </pre>
                        ))}
                      </details>
                    ))}
                    <details open={state.git.view !== "diff"}>
                      <summary>Git 조회 고정 원문</summary>
                      <pre className="checkout-patch">{state.git.output}</pre>
                    </details>
                    <p>
                      Git 조회는 실행 시점의 개인 문맥이며 공유 문서에 자동
                      저장하지 않습니다.
                    </p>
                  </>
                ) : null}
              </details>
              <div className="checkout-prepare">
                <h4>관리형 → checkout 반영 검토</h4>
                <label>
                  관리형 원본
                  <select
                    aria-label="checkout 반영할 관리형 파일"
                    value={selectedFile?.id ?? ""}
                    onChange={(event) => {
                      const file = files.find(
                        (item) => item.id === event.target.value,
                      );
                      setFileId(event.target.value);
                      if (file) setTargetPath(readIdeFile(file)!.path);
                    }}
                  >
                    <option value="">파일 선택</option>
                    {files.map((file) => (
                      <option key={file.id} value={file.id}>
                        {readIdeFile(file)!.path}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  checkout 대상 상대 경로
                  <input
                    aria-label="checkout 반영 대상 경로"
                    value={targetPath}
                    onChange={(event) => setTargetPath(event.target.value)}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={createOnly}
                    onChange={(event) => setCreateOnly(event.target.checked)}
                  />
                  새 파일 생성 전용 · 이미 있으면 거부
                </label>
                <button
                  className="secondary"
                  disabled={
                    busy || !selectedFile || !targetPath || !session.editable
                  }
                  onClick={() =>
                    void execute(() =>
                      client.prepare(selectedFile!.id, targetPath, createOnly),
                    )
                  }
                >
                  양쪽 원문·SHA·Git 문맥 고정해서 비교
                </button>
                <p>
                  미반영 표 초안이 아닌 저장된 관리형 정본을 읽습니다. 경로를
                  다르게 지정하면 새 사본이며 원래 파일 삭제·이름 변경은 하지
                  않습니다.
                </p>
              </div>
            </>
          ) : null}
        </>
      ) : null}
      {state.reviews.length ? (
        <div className="checkout-reviews">
          <h4>개인 고정 검토 원문 · {state.reviews.length}/4</h4>
          {state.reviews.map((review) => (
            <Review
              key={review.id}
              review={review}
              session={session}
              current={
                !!ready &&
                !!state.binding &&
                reviewCurrent(session, state.binding, review)
              }
              selected={selected.includes(review.id)}
              onSelect={(checked) => {
                setSelected((value) =>
                  checked
                    ? [...new Set([...value, review.id])]
                    : value.filter((id) => id !== review.id),
                );
                setConfirmed(false);
              }}
              onRemove={() =>
                void execute(() => client.removeReview(review.id))
              }
            />
          ))}
          <label>
            <input
              type="checkbox"
              aria-label="선택 checkout 파일 반영 확인"
              checked={confirmed}
              disabled={!ready || !selectedCurrent}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            선택한 기기·폴더·브랜치와 양쪽 원문을 검토했고 이 파일들만
            반영합니다.
          </label>
          <button
            className="secondary"
            disabled={
              busy ||
              state.busy ||
              !ready ||
              !selectedCurrent ||
              !confirmed ||
              !session.editable ||
              state.storageBlocked
            }
            onClick={() =>
              void execute(async () => {
                await client.apply(selected, confirmed);
                setConfirmed(false);
                setSelected([]);
              })
            }
          >
            확인한 선택 파일만 checkout에 반영
          </button>
          <p>
            파일별 SHA CAS로 수행합니다. 여러 파일 전체가 한 원자 트랜잭션은
            아니며 실패하면 나머지를 중지합니다. 앞선 성공을 자동
            rollback·재시도하지 않습니다.
          </p>
        </div>
      ) : null}
      {state.receipts.length ? (
        <details open>
          <summary>파일별 반영 영수증 · {state.receipts.length}</summary>
          <ol className="checkout-receipts">
            {state.receipts.map((receipt) => (
              <li key={receipt.id}>
                <strong>
                  {receipt.path} ·{" "}
                  {
                    {
                      applied: "반영 성공",
                      refused: "반영 거부",
                      unknown: "결과 미확정 · 다시 읽기 필요",
                      skipped: "요청하지 않음",
                    }[receipt.state]
                  }
                </strong>
                <p>
                  {receipt.message}
                  {receipt.currentSourceChanged
                    ? " 현재 관리형 원문은 전송한 검토 snapshot 이후 바뀌었습니다."
                    : ""}
                </p>
                <code>{receipt.sourceSha256}</code>
                <p>
                  {new Date(receipt.at).toLocaleString("ko")} ·{" "}
                  {receipt.workspaceId} · {receipt.hostId.slice(0, 12)}
                </p>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <details>
        <summary>개인 복구 기록 관리</summary>
        <p>
          검토 원문·영수증만 이 기기의 계정/서버/canvas/project 범위에
          보관합니다. 연결을 다시 승인하기 전에는 파일을 자동으로 읽거나 쓰지
          않습니다.
        </p>
        <button
          className="secondary"
          disabled={busy || state.busy}
          onClick={() => void execute(() => client.clearPrivate())}
        >
          이 개인 검토 기록만 비우기 · 두 정본 파일은 유지
        </button>
      </details>
    </section>
  );
}
