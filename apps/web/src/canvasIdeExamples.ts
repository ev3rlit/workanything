export type IdeExampleKind = "threejs" | "web";
export type IdeExampleFile = { path: string; text: string; mediaType: string };

export const IDE_EXAMPLE_CHOICES = [
  {
    id: "threejs" as const,
    title: "Three.js 추적 실험실",
    description: "같은 CSV·코드·CSS를 게임과 HUD에서 비교합니다.",
    entries: ["index.html", "ui-preview.html"],
  },
  {
    id: "web" as const,
    title: "CSV 상품 목록",
    description: "일반 웹의 이름·가격·합계를 같은 파일 계약으로 편집합니다.",
    entries: ["index.html", "pages/catalog.html"],
  },
];

type FileRecord = {
  path: string;
  url: string;
  mediaType: string;
  bytes: number;
  sha256: string;
};
type ExampleRecord = { title: string; totalBytes: number; files: FileRecord[] };
type ExampleManifest = {
  namespace: "workanything.ide-examples.v1";
  version: 1;
  examples: Record<IdeExampleKind, ExampleRecord>;
};

const safePath = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 1024 &&
  !/[\\\u0000-\u001f\u007f%?#:]/.test(value) &&
  value
    .split("/")
    .every((part) => part !== "" && part !== "." && part !== "..");
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const rootUrl = () =>
  new URL(`${import.meta.env.BASE_URL}ide-examples/`, location.href);

function readManifest(value: unknown): ExampleManifest {
  if (
    !object(value) ||
    value.namespace !== "workanything.ide-examples.v1" ||
    value.version !== 1 ||
    !object(value.examples)
  )
    throw new Error("예제 파일 목록의 버전을 읽을 수 없습니다.");
  for (const kind of ["threejs", "web"] as const) {
    const entry = value.examples[kind];
    if (
      !object(entry) ||
      typeof entry.title !== "string" ||
      !Array.isArray(entry.files) ||
      !entry.files.length ||
      entry.files.length > 128
    )
      throw new Error("예제 파일 목록의 형식이나 크기가 유효하지 않습니다.");
    const paths = new Set<string>();
    let total = 0;
    for (const file of entry.files) {
      if (
        !object(file) ||
        !safePath(file.path) ||
        !safePath(file.url) ||
        typeof file.mediaType !== "string" ||
        !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(file.mediaType) ||
        typeof file.bytes !== "number" ||
        !Number.isInteger(file.bytes) ||
        file.bytes < 0 ||
        file.bytes > 1_000_000 ||
        typeof file.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(file.sha256) ||
        paths.has(file.path)
      )
        throw new Error("예제에 중복 경로 또는 유효하지 않은 파일이 있습니다.");
      paths.add(file.path);
      total += file.bytes;
    }
    if (entry.totalBytes !== total || total > 12_000_000)
      throw new Error("예제 파일의 전체 크기가 목록과 일치하지 않습니다.");
  }
  return value as ExampleManifest;
}

let manifestPromise: Promise<ExampleManifest> | undefined;
function manifest(): Promise<ExampleManifest> {
  if (!manifestPromise)
    manifestPromise = fetch(new URL("index.json", rootUrl()), {
      credentials: "omit",
    })
      .then(async (response) => {
        if (!response.ok)
          throw new Error(
            `예제 파일 목록을 읽지 못했습니다 (${response.status}).`,
          );
        return readManifest(await response.json());
      })
      .catch((error) => {
        manifestPromise = undefined;
        throw error;
      });
  return manifestPromise;
}

/** Local, fixed source assets only; importing never runs code or installs packages. */
export async function ideExampleFiles(
  kind: IdeExampleKind,
): Promise<IdeExampleFile[]> {
  if (kind !== "threejs" && kind !== "web")
    throw new Error("지원하는 예제 종류를 선택하세요.");
  if (!crypto.subtle)
    throw new Error(
      "예제 파일의 무결성을 확인하려면 HTTPS 또는 localhost가 필요합니다.",
    );
  const entry = (await manifest()).examples[kind];
  return Promise.all(
    entry.files.map(async (file) => {
      const response = await fetch(new URL(file.url, rootUrl()), {
        credentials: "omit",
      });
      if (!response.ok)
        throw new Error(
          `${file.path}: 예제 파일 읽기 실패 (${response.status}).`,
        );
      const bytes = new Uint8Array(await response.arrayBuffer());
      const digest = Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
      if (bytes.length !== file.bytes || digest !== file.sha256)
        throw new Error(`${file.path}: 고정한 예제의 크기·SHA-256과 다릅니다.`);
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new Error(`${file.path}: 예제의 UTF-8 원문을 읽을 수 없습니다.`);
      }
      return { path: file.path, text, mediaType: file.mediaType };
    }),
  );
}
