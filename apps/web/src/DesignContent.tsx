import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { isStoredAsset, readAsset } from "./assetSource";
import {
  ArrowRight,
  Check,
  Download,
  Folder,
  Heart,
  Home,
  Mail,
  Plus,
  Search,
  Settings,
  Star,
  User,
} from "lucide-react";
import {
  designCss,
  designOf,
  designProblems,
  ordered,
  patchDesign,
  pathSvg,
  pathSvgMarkup,
  type Design,
  type Paint,
  type PathPoint,
  type ResolvedDesignNode,
} from "./design";
import type { CanvasObject, DocumentSession } from "./document";
import { CollaborativeText, Media } from "./content";
import { useImportedBackgrounds } from "./importBackgrounds";
import { useMaterials } from "./useMaterials";
import { ShaderEffectSurface } from "./ShaderPanel";

export const ICON_CATALOG = [
  { id: "search", name: "검색 Search", icon: Search },
  { id: "check", name: "확인 Check", icon: Check },
  { id: "plus", name: "추가 Plus", icon: Plus },
  { id: "heart", name: "하트 Heart", icon: Heart },
  { id: "star", name: "별 Star", icon: Star },
  { id: "user", name: "사용자 User", icon: User },
  { id: "settings", name: "설정 Settings", icon: Settings },
  { id: "folder", name: "폴더 Folder", icon: Folder },
  { id: "mail", name: "메일 Mail", icon: Mail },
  { id: "arrow-right", name: "오른쪽 화살표 Arrow right", icon: ArrowRight },
  { id: "home", name: "홈 Home", icon: Home },
  { id: "download", name: "다운로드 Download", icon: Download },
];
export function useDocumentFonts(objects: CanvasObject[], token: string) {
  const { fonts, key } = useMemo(() => {
    const fonts = objects
      .filter((item) => item.kind === "font")
      .map((item) => item.data.font as { family: string; url: string })
      .filter(Boolean);
    return { fonts, key: JSON.stringify(fonts) };
  }, [objects]);
  const [errors, setErrors] = useState<string[]>([]),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    const online = () => setRetry((value) => value + 1);
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, []);
  useEffect(() => {
    let active = true;
    const faces: FontFace[] = [];
    const controller = new AbortController();
    setErrors([]);
    void Promise.all(
      fonts.map(async (font) => {
        try {
          if (!isStoredAsset(font.url))
            throw new Error("저장한 첨부 폰트만 사용할 수 있습니다");
          const blob = await readAsset(
            font.url,
            token ?? "",
            controller.signal,
          );
          const face = new FontFace(font.family, await blob.arrayBuffer());
          await face.load();
          if (active) {
            document.fonts.add(face);
            faces.push(face);
          }
        } catch (error) {
          if (
            active &&
            !(error instanceof DOMException && error.name === "AbortError")
          )
            setErrors((previous) => [
              ...previous,
              `${font.family}: ${error instanceof Error ? error.message : "폰트를 읽을 수 없습니다"}`,
            ]);
        }
      }),
    );
    return () => {
      active = false;
      controller.abort();
      for (const face of faces) document.fonts.delete(face);
    };
  }, [key, token, retry]);
  return errors;
}
function Gradient({ paint, id }: { paint: Paint; id: string }) {
  const stops = ordered(paint.stops).map((stop) => (
    <stop key={stop.id} offset={stop.offset} stopColor={stop.color} />
  ));
  if (paint.type === "radial")
    return (
      <radialGradient
        id={id}
        cx={`${paint.cx ?? 50}%`}
        cy={`${paint.cy ?? 50}%`}
        r="70%"
      >
        {stops}
      </radialGradient>
    );
  const angle = ((paint.angle ?? 90) * Math.PI) / 180,
    dx = Math.sin(angle) * 50,
    dy = Math.cos(angle) * 50;
  return (
    <linearGradient
      id={id}
      x1={`${50 - dx}%`}
      y1={`${50 + dy}%`}
      x2={`${50 + dx}%`}
      y2={`${50 - dy}%`}
    >
      {stops}
    </linearGradient>
  );
}
function PathGraphic({
  object,
  session,
  editable,
}: {
  object: CanvasObject;
  session?: DocumentSession;
  editable: boolean;
}) {
  const design = designOf(object),
    [draft, setDraft] = useState<{
      id: string;
      values: Partial<PathPoint>;
    } | null>(null),
    svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!editable) setDraft(null);
  }, [editable]);
  const paints = ordered(design.fills);
  const path = design.path;
  const visual =
    draft && path?.points
      ? {
          ...object,
          data: {
            ...object.data,
            design: {
              ...design,
              path: {
                ...path,
                points: {
                  ...path.points,
                  [draft.id]: {
                    ...path.points[draft.id],
                    ...draft.values,
                  },
                },
              },
            },
          },
        }
      : object;
  const d = pathSvg(visual),
    unique = `design-${object.id.replace(/[^a-z0-9_-]/gi, "-")}`;
  const point = (event: React.PointerEvent): { x: number; y: number } => {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const value = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix.inverse(),
    );
    return { x: Math.round(value.x), y: Math.round(value.y) };
  };
  const handle = (
    anchor: PathPoint,
    current: PathPoint,
    kind: "anchor" | "in" | "out",
  ) => {
    const x =
        kind === "anchor"
          ? current.x
          : current.x +
            (kind === "in" ? (current.inX ?? 0) : (current.outX ?? 0)),
      y =
        kind === "anchor"
          ? current.y
          : current.y +
            (kind === "in" ? (current.inY ?? 0) : (current.outY ?? 0));
    const values = (position: { x: number; y: number }): Partial<PathPoint> =>
      kind === "anchor"
        ? position
        : kind === "in"
          ? { inX: position.x - anchor.x, inY: position.y - anchor.y }
          : { outX: position.x - anchor.x, outY: position.y - anchor.y };
    const commit = (next: Partial<PathPoint>) => {
      if (!session) return;
      patchDesign(session, object.id, {
        ...Object.fromEntries(
          Object.entries(next).map(([key, value]) => [
            `path.points.${anchor.id}.${key}`,
            value,
          ]),
        ),
        "path.pathD": undefined,
      });
    };
    const label =
      kind === "anchor"
        ? `경로 점 ${anchor.order + 1}`
        : `경로 점 ${anchor.order + 1} ${kind} 제어점`;
    return (
      <g key={kind}>
        <circle
          className="path-control-hit"
          role="button"
          tabIndex={0}
          aria-label={label}
          cx={x}
          cy={y}
          r={kind === "anchor" ? 5 : 4}
          fill="transparent"
          stroke="transparent"
          strokeWidth={16}
          vectorEffect="non-scaling-stroke"
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            setDraft({ id: anchor.id, values: values(point(event)) });
          }}
          onPointerMove={(event) => {
            if (
              draft?.id !== anchor.id ||
              !event.currentTarget.hasPointerCapture(event.pointerId)
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            setDraft({ id: anchor.id, values: values(point(event)) });
          }}
          onPointerUp={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            event.preventDefault();
            event.stopPropagation();
            commit(values(point(event)));
            event.currentTarget.releasePointerCapture(event.pointerId);
            setDraft(null);
          }}
          onPointerCancel={() => setDraft(null)}
          onKeyDown={(event) => {
            if (
              !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                event.key,
              )
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            const step = event.shiftKey ? 10 : 1;
            commit(
              values({
                x:
                  x +
                  (event.key === "ArrowLeft"
                    ? -step
                    : event.key === "ArrowRight"
                      ? step
                      : 0),
                y:
                  y +
                  (event.key === "ArrowUp"
                    ? -step
                    : event.key === "ArrowDown"
                      ? step
                      : 0),
              }),
            );
          }}
        >
          <title>{label} · 드래그 또는 방향키로 이동, Shift 10px</title>
        </circle>
        <circle
          cx={x}
          cy={y}
          r={kind === "anchor" ? 5 : 3}
          fill="#fff"
          stroke={kind === "anchor" ? "var(--accent)" : "var(--muted)"}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
      </g>
    );
  };
  return (
    <svg
      ref={svg}
      className="design-path"
      viewBox={`0 0 ${object.width} ${object.height}`}
      preserveAspectRatio="none"
      aria-label="벡터 경로"
    >
      <g
        dangerouslySetInnerHTML={{
          __html: pathSvgMarkup(visual, unique, true),
        }}
      />
      {editable && session
        ? ordered(path?.points).map((anchor) => {
            const current =
              draft?.id === anchor.id ? { ...anchor, ...draft.values } : anchor;
            return (
              <g key={anchor.id} className="path-anchor">
                {current.inX || current.inY ? (
                  <>
                    <line
                      x1={current.x}
                      y1={current.y}
                      x2={current.x + (current.inX ?? 0)}
                      y2={current.y + (current.inY ?? 0)}
                      stroke="#8597ba"
                    />
                    {handle(anchor, current, "in")}
                  </>
                ) : null}
                {current.outX || current.outY ? (
                  <>
                    <line
                      x1={current.x}
                      y1={current.y}
                      x2={current.x + (current.outX ?? 0)}
                      y2={current.y + (current.outY ?? 0)}
                      stroke="#8597ba"
                    />
                    {handle(anchor, current, "out")}
                  </>
                ) : null}
                {handle(anchor, current, "anchor")}
              </g>
            );
          })
        : null}
    </svg>
  );
}
export default function DesignContent({
  object,
  session,
  editing = false,
  selectedIds = [],
}: {
  object: CanvasObject;
  session?: DocumentSession;
  editing?: boolean;
  selectedIds?: string[];
}) {
  const root: ResolvedDesignNode = {
    ...object,
    children: (object.data.__resolvedChildren ?? []) as ResolvedDesignNode[],
    sourceObjectId: object.id,
    sourcePath: "$root",
    issues: [...((object.data.__resolvedIssues ?? []) as string[])],
  };
  const backgroundNodes: CanvasObject[] = [];
  const collectBackgrounds = (node: ResolvedDesignNode) => {
    backgroundNodes.push(node);
    node.children.forEach(collectBackgrounds);
  };
  collectBackgrounds(root);
  const backgrounds = useImportedBackgrounds(
    backgroundNodes,
    session?.auth.token,
  );
  const materials = useMaterials(
    backgroundNodes,
    session?.snapshot().objects ?? backgroundNodes,
  );
  root.issues.push(...backgrounds.errors, ...materials.errors);
  function render(
    node: ResolvedDesignNode,
    parent?: ResolvedDesignNode,
  ): React.ReactNode {
    node = {
      ...node,
      data: {
        ...node.data,
        __materializedPaints:
          materials.images[node.id] ?? node.data.__materializedPaints,
      },
    };
    const design = designOf(node),
      problems = designProblems(node),
      isPath =
        !problems.length && (node.kind === "path" || Boolean(design.path)),
      Icon = ICON_CATALOG.find((icon) => icon.id === design.icon)?.icon ?? Star;
    const style = designCss(node) as CSSProperties;
    if (typeof style.backgroundImage === "string")
      style.backgroundImage = backgrounds.resolve(style.backgroundImage);
    if (node.kind === "text" && !design.fills && !node.data.importStyle)
      style.background = "transparent";
    if (node.kind === "shape" && node.data.shape === "ellipse")
      style.borderRadius = "50%";
    if (isPath) {
      delete style.backgroundColor;
      delete style.backgroundImage;
      delete style.outline;
      delete style.outlineOffset;
      delete style.boxShadow;
      delete style.filter;
      style.background = "transparent";
    }
    const rootNode = !parent;
    return (
      <div
        key={node.id}
        className={`design-node design-kind-${node.kind} ${selectedIds.includes(node.sourceObjectId) && !node.instanceId ? "design-child-selected" : ""}`}
        data-design-source={node.sourceObjectId}
        data-design-node={node.id}
        data-material-pending={materials.pending}
        data-resources-pending={backgrounds.pending}
        data-resources-error={backgrounds.errors.length > 0}
        data-design-path={node.sourcePath}
        style={{
          position: rootNode ? "relative" : "absolute",
          left: rootNode ? undefined : node.x - parent!.x,
          top: rootNode ? undefined : node.y - parent!.y,
          width: rootNode ? "100%" : node.width,
          height: rootNode ? "100%" : node.height,
          boxSizing: "border-box",
          ...style,
          display: node.data.hidden ? "none" : undefined,
        }}
        onPointerMove={!parent ? materials.onPointerMove : undefined}
        onDoubleClick={(event) => {
          if (!rootNode) {
            event.stopPropagation();
            window.dispatchEvent(
              new CustomEvent("workanything-design-select", {
                detail: {
                  id: node.instanceId ?? node.sourceObjectId,
                  sourcePath: node.sourcePath,
                },
              }),
            );
          }
        }}
      >
        {session &&
        !(rootNode && editing) &&
        ordered(design.shaderEffects).some(
          (effect) => effect.enabled !== false,
        ) ? (
          <ShaderEffectSurface object={node} session={session} />
        ) : null}
        {rootNode && materials.pending ? (
          <span className="material-pending">
            효과 갱신 중 · 이전 프레임 표시
          </span>
        ) : null}
        <div className="design-base">
          {node.issues.length ? (
            <div className="design-issue" role="alert">
              {node.issues.join(" · ")}
            </div>
          ) : null}
          {isPath ? (
            <PathGraphic
              object={node}
              session={session}
              editable={rootNode && editing && Boolean(session?.editable)}
            />
          ) : node.kind === "icon" || design.icon ? (
            <div className="design-icon">
              <Icon
                width="100%"
                height="100%"
                color={String(design.foreground ?? "#2559d6")}
                strokeWidth={design.iconStrokeWidth ?? 1.8}
              />
            </div>
          ) : node.kind === "slot" || design.slot ? (
            <div className="design-slot-label">
              {!node.children.length
                ? `슬롯 · ${design.slot?.name ?? node.title}`
                : null}
            </div>
          ) : ["text", "sticky", "code", "markdown", "emoji", "shape"].includes(
              node.kind,
            ) ? (
            rootNode && editing && session ? (
              <CollaborativeText
                session={session}
                objectId={node.id}
                readOnly={!session.editable}
                code={node.kind === "code"}
                inheritFont
                autoFocus
              />
            ) : (
              <div
                className={`design-text ${node.kind === "code" ? "design-code" : ""}`}
                style={{
                  color: design.foreground
                    ? String(design.foreground)
                    : "inherit",
                  fontSize:
                    design.typography?.size ??
                    (node.kind === "emoji" ? 48 : "inherit"),
                  textAlign:
                    node.kind === "shape"
                      ? (design.typography?.align ?? "center")
                      : undefined,
                }}
              >
                {node.text}
              </div>
            )
          ) : node.kind === "image" && session ? (
            <Media object={node} session={session} />
          ) : null}
          {node.children.map((child) => render(child, node))}
        </div>
      </div>
    );
  }
  return render(root);
}
