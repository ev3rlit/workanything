import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Download,
  FileInput,
  Package,
  Plus,
  Search,
  Trash2,
  Upload,
  Code2,
  Settings2,
  Bot,
  BookText,
  LayoutTemplate,
  Workflow,
  Gauge,
  SlidersHorizontal,
  Waypoints,
  Boxes,
} from "lucide-react";
import { rcompare } from "semver";
import {
  categories,
  type Category,
  type Edition,
  type Component,
} from "@workanything/ade-sdk/catalog";
import { revealObject } from "../../objectSearch";
import type { SurfaceProps } from "../types";
import { ade, download, errorText, canonical } from "../model";
import { referenceIndex } from "../versions";
import { Guard, Select } from "../widgets";
import {
  names,
  permissions,
  publish,
  key,
  readPublication,
  accepts,
  make,
  isNative,
  type Published,
} from "./catalog";
import {
  inventory,
  install,
  uninstall,
  publishedCards,
  share,
  useEdition,
  type Shelf,
} from "./store";
import Definition from "./Definition";
import { parseEdition } from "./catalog";
import "./market.css";
const icons = {
  object: Package,
  agent: Bot,
  skill: BookText,
  template: LayoutTemplate,
  workflow: Workflow,
  renderer: Gauge,
  inspector: SlidersHorizontal,
  integration: Waypoints,
  domain: Boxes,
};

export default function Marketplace(props: SurfaceProps) {
  const { session, object, objects, editing, active, report, readOnly } = props;
  const [list, refresh] = useState<Shelf[]>([]);
  const [author, create] = useState<Edition | null>(null);
  const [search, query] = useState("");
  const [selected, select] = useState<Published | null>(null);
  const [remove, confirm] = useState(false);
  const [agent, assign] = useState("");
  const generation = useRef(0),
    input = useRef<HTMLInputElement>(null);
  const update = useCallback(async () => {
    const id = ++generation.current;
    try {
      const values = await inventory(session);
      if (generation.current === id) refresh(values);
    } catch (e) {
      if (id === generation.current) report(errorText(e));
    }
  }, [session]);
  useEffect(() => {
    if (!active || !editing) return;
    void update();
    window.addEventListener("workanything:plugins-changed", update);
    window.addEventListener("focus", update);
    return () => {
      generation.current++;
      window.removeEventListener("workanything:plugins-changed", update);
      window.removeEventListener("focus", update);
    };
  }, [update, active, editing]);
  const published = useMemo(
    () => publishedCards(objects, object.id),
    [objects, object.id],
  );
  const rows = useMemo(() => {
    const all = new Map<string, Published>();
    for (const p of [...list, ...published]) all.set(p.digest, p);
    return [...all.values()].sort(
      (a, b) =>
        a.edition.id.localeCompare(b.edition.id) ||
        rcompare(a.edition.version, b.edition.version),
    );
  }, [published, list]);
  const row = selected?.edition;
  const releases = row ? rows.filter((p) => p.edition.id === row.id) : [];
  if (selected && !releases.some((p) => p.digest === selected.digest))
    releases.unshift(selected);
  const matches = rows.filter((o) =>
    [
      o.edition.title,
      key(o.edition),
      names[o.edition.component.kind],
      o.edition.component.kind,
    ]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const latest = [
    ...new Map([...matches].reverse().map((o) => [o.edition.id, o])).values(),
  ].reverse();
  const status = list.find((o) => o.digest === selected?.digest);
  const duplicate =
    row &&
    list.some(
      (o) => key(o.edition) === key(row) && o.digest !== selected?.digest,
    );
  const allowed = active && !readOnly;
  function show(next: Published | null) {
    report("");
    confirm(false);
    assign("");
    create(null);
    select(next);
  }
  function draft() {
    const value: Edition = row ?? {
      namespace: "workanything.ade.pack.v1",
      id: "",
      title: "",
      version: "1.0.0",
      component: make("object", "확률 계산기"),
    };
    const patch = value.version.split(/[.+-]/);
    report("");
    create({
      ...value,
      version: row
        ? [patch[0], patch[1], Number(patch[2]) + 1].join(".")
        : value.version,
    });
  }
  async function open(file: File) {
    try {
      if (file.size > 400000)
        throw Error("64 KiB 이내의 패키지 정의를 선택하세요.");
      show(await readPublication(JSON.parse(await file.text())));
    } catch (e) {
      report(errorText(e));
    }
  }
  if (!editing) return null;
  if (author)
    return (
      <Composer
        {...props}
        initial={author}
        done={show}
        close={() => {
          report("");
          create(null);
        }}
      />
    );
  if (row && selected)
    return (
      <section className="ade-body ade-market">
        <div className="ade-row">
          <button
            aria-label="보관함 목록"
            title="보관함 목록"
            onClick={() => show(null)}
          >
            <ArrowLeft size={15} />
          </button>
          <strong>{row.title}</strong>
          <small>{names[row.component.kind]}</small>
          <button
            className="end"
            aria-label="배포본 저장"
            title="배포본 저장"
            onClick={() =>
              download(
                key(row) + ".wa-pack.json",
                JSON.stringify(
                  { edition: row, digest: selected.digest },
                  null,
                  2,
                ),
              )
            }
          >
            <Download size={15} />
          </button>
        </div>
        <div className="ade-row">
          {releases.length > 1 ? (
            <>
              <code>{row.id}</code>
              <select
                className="end"
                aria-label="배포 버전"
                value={selected.digest}
                onChange={(e) =>
                  show(
                    releases.find((p) => p.digest === e.currentTarget.value) ??
                      null,
                  )
                }
              >
                {releases.map((p) => {
                  const status = list.find((o) => o.digest === p.digest);
                  const collision = releases.some(
                    (o) =>
                      o.digest !== p.digest &&
                      o.edition.version === p.edition.version,
                  );
                  return (
                    <option key={p.digest} value={p.digest}>
                      {p.edition.version}
                      {collision ? " · " + p.digest.slice(0, 8) : ""}
                      {status?.installed
                        ? " · " + (status.enabled ? "설치됨" : "비활성")
                        : ""}
                    </option>
                  );
                })}
              </select>
            </>
          ) : (
            <code>{key(row)}</code>
          )}
        </div>
        <p>
          {session.personal ? "이 기기" : "협업 서버"} ·{" "}
          {permissions(row.component.kind)}
        </p>
        {duplicate ? (
          <div role="alert" className="ade-error">
            같은 버전에 다른 내용이 있습니다. 버전을 변경하세요.
          </div>
        ) : null}
        <details>
          <summary>내용과 SHA-256</summary>
          <small>{selected.digest}</small>
          <pre>{JSON.stringify(row.component, null, 2)}</pre>
        </details>
        {row.component.kind === "skill" &&
        status?.enabled &&
        status.installed ? (
          <label>
            적용 대상
            <select
              value={agent}
              onChange={(e) => assign(e.target.value)}
              aria-label="스킬 대상"
            >
              <option value="">지침으로 배치</option>
              {[...referenceIndex(objects).values()]
                .filter((o) => ade(o)?.tool === "agent" && !o.data.locked)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title}
                  </option>
                ))}
            </select>
          </label>
        ) : null}
        {remove ? (
          <div className="ade-row">
            <small>설치만 제거하고 기존 데이터는 유지합니다.</small>
            <button onClick={() => confirm(false)}>취소</button>
            <Guard
              disabled={!allowed}
              report={report}
              run={async () => {
                if (status) {
                  await uninstall(session, object, status);
                  await update();
                  confirm(false);
                }
              }}
            >
              설치 제거
            </Guard>
          </div>
        ) : (
          <div className="ade-row ade-actions">
            <button disabled={!allowed} onClick={draft}>
              새 버전
            </button>
            {status?.installed && status.owner === session.auth.user.id ? (
              <button
                aria-label="제거"
                title="제거"
                onClick={() => confirm(true)}
                disabled={!allowed}
              >
                <Trash2 size={15} />
              </button>
            ) : null}
            <span className="end" />
            {status?.enabled && status.installed ? (
              <Guard
                disabled={!allowed}
                report={report}
                primary
                run={async () => {
                  const items = await useEdition(
                    session,
                    object,
                    selected,
                    agent || undefined,
                  );
                  revealObject(
                    items[0].id,
                    false,
                    true,
                    items.map((o) => o.id),
                  );
                }}
              >
                {agent ? "지침 추가" : "캔버스에 추가"}
              </Guard>
            ) : (
              <Guard
                disabled={!allowed || !!duplicate}
                report={report}
                primary
                run={async () => {
                  await install(session, object, selected);
                  await update();
                }}
              >
                {status?.installed ? "활성화" : "설치"}
              </Guard>
            )}
          </div>
        )}
      </section>
    );
  return (
    <section className="ade-body ade-market">
      <div className="ade-row">
        <Search size={15} />
        <input
          data-ade-autofocus
          aria-label="확장 검색"
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.nativeEvent.isComposing &&
              latest.length === 1
            ) {
              e.preventDefault();
              show(latest[0]);
            }
          }}
          type="search"
          value={search}
          onChange={(e) => query(e.target.value)}
          placeholder="이름 또는 종류"
        />
        <input
          ref={input}
          type="file"
          hidden
          accept=".json,application/json"
          aria-label="배포본 파일"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.currentTarget.value = "";
            if (file) void open(file);
          }}
        />
        <button
          title="배포본 열기"
          aria-label="배포본 열기"
          onClick={() => input.current?.click()}
        >
          <FileInput size={16} />
        </button>
        <button
          aria-label="새 패키지"
          title="새 패키지"
          className="ade-primary"
          disabled={!allowed}
          onClick={draft}
        >
          <Plus size={16} />
        </button>
      </div>
      <div className="ade-catalog">
        {latest.map((p) => {
          const Icon = icons[p.edition.component.kind];
          const status = list.find((o) => o.digest === p.digest);
          return (
            <button
              key={p.digest}
              aria-label={key(p.edition)}
              onClick={() => show(p)}
            >
              <Icon size={17} />
              <span>
                <strong>{p.edition.title}</strong>
                <small>
                  {names[p.edition.component.kind]} · {key(p.edition)}
                </small>
              </span>
              <small>
                {status
                  ? status.installed
                    ? status.enabled
                      ? "설치됨"
                      : "비활성"
                    : "보관됨"
                  : "게시됨"}
              </small>
            </button>
          );
        })}
      </div>
    </section>
  );
}
function Composer({
  initial,
  done,
  close,
  session,
  object,
  objects,
  readOnly,
  active,
  report,
}: SurfaceProps & {
  initial: Edition;
  done: (p: Published) => void;
  close: () => void;
}) {
  const [meta, set] = useState(initial);
  const [kind, choose] = useState<Category>(initial.component.kind);
  const [body, edit] = useState(JSON.stringify(initial.component, null, 2));
  const [source, select] = useState("");
  const [captured, snapshot] = useState("");
  const [parts, group] = useState<string[]>([]);
  const [raw, setRaw] = useState(false);
  const [value, setValue] = useState(initial.component);
  const [generation, rerender] = useState(0);
  const [busy, run] = useState(false);
  const setComponent = (c: Component) => {
    edit(JSON.stringify(c, null, 2));
    setValue(c);
    rerender((i) => i + 1);
  };
  const mode = () => {
    try {
      if (raw) {
        const parsed = parseEdition({
          ...meta,
          id: meta.id || "draft.preview",
          title: meta.title || "미리보기",
          component: JSON.parse(body),
        });
        if (parsed.component.kind !== kind)
          throw Error("선택한 종류를 확인하세요.");
        setComponent(parsed.component);
      }
      report("");
      setRaw(!raw);
    } catch (e) {
      report(errorText(e).slice(0, 320));
    }
  };
  const candidates = [...referenceIndex(objects).values()].filter((o) =>
    accepts(kind, o),
  );
  const collection = publishedCards(objects, object.id).filter((o) =>
    isNative(o.edition.component),
  );
  const available = Object.fromEntries(
    categories.map((k) => [k, names[k]]),
  ) as typeof names;
  const update = (type: Category, id: string) => {
    try {
      const subject = candidates.find((o) => o.id === id);
      const value = make(
        type,
        subject?.title || meta.title || names[type],
        subject,
      );
      choose(type);
      select(id);
      snapshot(subject ? canonical(subject) : "");
      group([]);
      setComponent(value);
      report("");
      if (subject && !meta.title) set({ ...meta, title: subject.title });
    } catch (e) {
      report(errorText(e));
    }
  };
  async function post() {
    if (busy || !active || readOnly) return;
    report("");
    run(true);
    try {
      const subject = candidates.find((o) => o.id === source);
      if (source && (!subject || canonical(subject) !== captured))
        throw Error("원본이 바뀌었습니다. 내용을 다시 선택하세요.");
      const item = await publish({ ...meta, component: JSON.parse(body) });
      if (item.edition.component.kind !== kind)
        throw Error("선택한 종류를 확인하세요.");
      const refs = subject
        ? [subject]
        : collection
            .filter((o) => parts.includes(o.digest))
            .map((o) => o.origin);
      await share(session, object, item, refs);
      done(item);
    } catch (e) {
      report(errorText(e).slice(0, 320));
    } finally {
      run(false);
    }
  }
  return (
    <section className="ade-body ade-market">
      <div className="ade-row">
        <button
          aria-label="게시 취소"
          title="게시 취소"
          onClick={close}
          disabled={busy}
        >
          <ArrowLeft size={15} />
        </button>
        <Select
          name="배포 종류"
          choices={available}
          value={kind}
          change={(value) => update(value, "")}
        />
        <input
          autoFocus
          aria-label="패키지 이름"
          maxLength={70}
          value={meta.title}
          onChange={(e) => set({ ...meta, title: e.target.value })}
          placeholder="이름"
        />
      </div>
      <div className="ade-row">
        <input
          aria-label="패키지 ID"
          value={meta.id}
          maxLength={96}
          placeholder="studio.motion"
          onChange={(e) => set({ ...meta, id: e.target.value })}
        />
        <input
          aria-label="패키지 버전"
          value={meta.version}
          maxLength={80}
          onChange={(e) => set({ ...meta, version: e.target.value })}
        />
      </div>
      {candidates.length ? (
        <select
          aria-label="배포 원본"
          value={source}
          onChange={(e) => update(kind, e.target.value)}
        >
          <option value="">기본 정의</option>
          {candidates.map((o) => (
            <option value={o.id} key={o.id}>
              {o.title}
            </option>
          ))}
        </select>
      ) : null}
      {!raw && kind === "domain" && collection.length ? (
        <details>
          <summary>게시한 구성 요소</summary>
          {collection.map((o) => (
            <label key={o.digest} className="ade-part">
              <input
                type="checkbox"
                checked={parts.includes(o.digest)}
                onChange={(e) => {
                  const next = e.target.checked
                    ? [...parts, o.digest]
                    : parts.filter((k) => k !== o.digest);
                  group(next);
                  setComponent({
                    kind: "domain",
                    items: collection.flatMap((i) =>
                      next.includes(i.digest) && isNative(i.edition.component)
                        ? [
                            {
                              title: i.edition.title,
                              component: i.edition.component,
                            },
                          ]
                        : [],
                    ),
                  });
                }}
              />
              {o.edition.title} · {o.edition.version}
            </label>
          ))}
        </details>
      ) : null}
      {raw ? (
        <textarea
          spellCheck={false}
          rows={7}
          aria-label="패키지 정의"
          value={body}
          onChange={(e) => edit(e.target.value)}
        />
      ) : (
        <Definition
          key={generation}
          initial={value}
          update={(c) => edit(JSON.stringify(c, null, 2))}
        />
      )}
      <button
        className="ade-definition-mode"
        type="button"
        aria-pressed={raw}
        onClick={mode}
      >
        {raw ? <Settings2 size={14} /> : <Code2 size={14} />}
        {raw ? "설정" : "JSON"}
      </button>
      <div className="ade-row ade-actions">
        <small>{permissions(kind)}</small>
        <button
          className="end ade-primary"
          disabled={
            !active ||
            readOnly ||
            busy ||
            !meta.title.trim() ||
            !meta.id.trim() ||
            !body.trim()
          }
          onClick={() => void post()}
        >
          <Upload size={14} />
          게시
        </button>
      </div>
    </section>
  );
}
