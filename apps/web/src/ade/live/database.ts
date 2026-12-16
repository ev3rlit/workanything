import { z } from "zod";
import type { CanvasObject, DocumentSession } from "../../document";
import { archive, unpack } from "../assets";
import { assertExecution, canonical, checkSize, commit } from "../model";
import { validateSheet, type Sheet } from "../workflow/sheet";
import { decodeDb, encodeDb, type Command, type Output } from "./sql";
const saved = z.tuple([
  z.object({
    sql: z.string().max(64000),
    tables: z.array(z.string().max(200)).max(100),
    engine: z.string().max(64),
    image: z.object({
      content: z.string().max(280000).optional(),
      digest: z.string().length(64),
      url: z.string().optional(),
      bytes: z.number().int(),
    }),
    at: z.number(),
  }),
]);
export function savedDb(object: CanvasObject) {
  return saved.safeParse(object.data.adeSqlite).data?.[0];
}
export async function databaseImage(
  session: DocumentSession,
  object: CanvasObject,
  signal: AbortSignal,
) {
  const value = savedDb(object);
  if (!value) {
    if (object.data.adeSqlite) throw Error("SQLite 사본 정보를 확인하세요.");
    return;
  }
  return decodeDb(await unpack(session, value.image, signal));
}
export function query(command: Command, signal: AbortSignal) {
  return new Promise<Output>((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL("./sql.worker.ts", import.meta.url), {
      type: "module",
    });
    const close = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      worker.terminate();
    };
    const fail = (error: string) => {
      close();
      reject(Error(error));
    };
    const cancel = () => fail("쿼리를 중단했습니다.");
    const timer = setTimeout(
      () => fail("실행 시간 5초 초과 · 조건을 좁혀 다시 실행하세요."),
      5000,
    );
    worker.onmessage = ({ data }) => {
      if (!data.result) fail(String(data.error));
      else {
        close();
        resolve(data.result);
      }
    };
    worker.onerror = () => fail("SQLite를 실행하지 못했습니다.");
    signal.addEventListener("abort", cancel, { once: true });
    try {
      worker.postMessage(command);
    } catch (error) {
      close();
      reject(error);
    }
  });
}
function fresh(session: DocumentSession, object: CanvasObject, actor: string) {
  const now = assertExecution(session, object.id);
  if (
    now.kind !== "database" ||
    actor !== session.auth.user.id ||
    canonical(now.data.adeSqlite) !== canonical(object.data.adeSqlite)
  )
    throw Error("저장된 사본이 바뀌었습니다. 새로 읽은 뒤 실행하세요.");
  return now;
}
export async function saveDb(
  session: DocumentSession,
  object: CanvasObject,
  projectId: string | undefined,
  sql: string,
  result: Output,
  signal: AbortSignal,
) {
  const actor = session.auth.user.id;
  fresh(session, object, actor);
  signal.throwIfAborted();
  const image = await archive(
    session,
    object.id,
    projectId,
    encodeDb(result.bytes),
  );
  signal.throwIfAborted();
  const now = fresh(session, object, actor);
  const payload = saved.parse([
    {
      image,
      sql,
      tables: result.tables,
      at: Date.now(),
      engine: result.engine,
    },
  ]);
  checkSize({ ...now.data, adeSqlite: payload });
  commit(session, [], () =>
    session.update(object.id, { data: { adeSqlite: payload } }),
  );
  return payload[0];
}
export function publishDb(
  session: DocumentSession,
  object: CanvasObject,
  sheet: Sheet,
) {
  const now = fresh(session, object, session.auth.user.id);
  if (canonical(now.data.snapshot) !== canonical(object.data.snapshot))
    throw Error("저장된 결과가 바뀌었습니다.");
  const data = validateSheet(sheet);
  const snapshot = {
    type: "database",
    ...data,
    truncated: false,
    table: "",
    query: "",
    observedAt: new Date().toISOString(),
  };
  checkSize({ ...now.data, snapshot });
  commit(session, [], () => session.update(object.id, { data: { snapshot } }));
}
