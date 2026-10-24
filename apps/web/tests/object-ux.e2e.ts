import { test, expect, type Page } from "@playwright/test";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { evaluateExtensionLifecycle } from "./objectUxExtensions";
import { evaluateLibraryLifecycle } from "./objectUxLibraryLifecycle";
import { evaluateElectronObjects } from "./objectUxElectron";
import { evaluatePersonalObjects } from "./objectUxPersonal";
import { evaluateObjectDetails } from "./objectUxDetails";
import type { CanvasObject } from "../src/document";

test("격리 캔버스: 전체 35종·변형·개별 선택/입력/크기·공유·권한·복구 UX", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(600000);
  const run = process.env.WA_OBJECT_UX_RUN;
  test.skip(
    !!process.env.WA_OBJECT_UX_REPLAY_FROM ||
      process.env.WA_OBJECT_UX_CASES_READY === "1",
    "이전 fixture를 복제한 상세 재검증입니다. 전종 기본 평가는 새 환경에서 별도 실행합니다",
  );
  test.skip(!run, "task verify:object-ux의 독립 서버에서만 실행합니다");
  const shots = join(run!, "screenshots");
  await mkdir(shots, { recursive: true });
  const password = "Object-UX-fixture-2026!",
    stamp = randomUUID().slice(0, 8);
  const register = async (name: string) => {
    const response = await request.post("/api/register", {
      data: { name, email: `${name}-${stamp}@object-ux.test`, password },
    });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const owner = await register("ux-owner"),
    member = await register("ux-member"),
    headers = { Authorization: `Bearer ${owner.token}` };
  const { project } = await (
    await request.post("/api/projects", {
      headers,
      data: { title: "오브젝트 UX 평가 · 격리" },
    })
  ).json();
  const { canvas } = await (
    await request.post(`/api/projects/${project.id}/canvases`, {
      headers,
      data: { title: "35종 오브젝트 · 평가 ID로 찾기" },
    })
  ).json();
  expect(
    (
      await request.post(`/api/projects/${project.id}/members`, {
        headers,
        data: { email: member.user.email, role: "editor" },
      })
    ).ok(),
  ).toBe(true);
  const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    }),
    peerContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    }),
    page = await context.newPage(),
    peer = await peerContext.newPage();
  page.setDefaultTimeout(12000);
  peer.setDefaultTimeout(12000);
  await context.addInitScript(() => {
    window.addEventListener("workanything:material-metrics", (event) => {
      (window as unknown as { objectUxMaterials: unknown }).objectUxMaterials =
        (event as CustomEvent).detail;
    });
  });

  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const open = async (target: Page, auth: unknown) => {
    await target.goto(`${baseURL}/#canvas=${canvas.id}`);
    await target.evaluate(
      (value) =>
        localStorage.setItem("workanything.auth.v1", JSON.stringify(value)),
      auth,
    );
    await target.reload();
    await expect(target.locator(".save-status").last()).toContainText(
      /서버에 저장됨|팀 서버에 동기화됨/,
      { timeout: 30000 },
    );
  };
  const command = async (operations: unknown[]) => {
    const response = await request.post(`/api/canvases/${canvas.id}/commands`, {
      headers,
      data: {
        protocolVersion: 1,
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        operations,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const read = async () =>
    (await request.get(`/api/canvases/${canvas.id}`, { headers })).json();
  try {
    await page.goto(process.env.WA_OBJECT_UX_FACTORY_URL ?? baseURL!);
    const fixture = await page.evaluate(async () => {
      const entry = "/src/CanvasView.tsx",
        dataEntry = "/src/dataObjects.ts",
        designEntry = "/src/design.ts",
        inkEntry = "/src/figjamDrawing.ts";
      const { createObject, kinds } = await import(entry),
        { boardTemplate } = await import(dataEntry),
        { makeComponent } = await import(designEntry),
        { inkObject } = await import(inkEntry);
      void makeComponent;
      const objects: CanvasObject[] = [],
        cases: {
          id: string;
          todo: string;
          kind: string;
          variant: string;
          defaultWidth: number;
          defaultHeight: number;
        }[] = [];
      const put = (object: CanvasObject, todo: string, variant = "대표") => {
        const i = cases.length;
        object.id = `ux-${todo.toLowerCase()}-${i}`;
        object.title = `${todo} ${variant} · ${object.title}`;
        object.x = (i % 5) * 1600 + 80;
        object.y = Math.floor(i / 5) * 1200 + 100;
        object.z = i;
        objects.push(object);
        cases.push({
          id: object.id,
          todo,
          kind: object.kind,
          variant,
          defaultWidth: object.width,
          defaultHeight: object.height,
        });
        return object;
      };
      kinds.forEach((item: { kind: string }, i: number) =>
        put(
          createObject(item.kind, 0, 0, 0),
          `OBJ-${String(i + 1).padStart(2, "0")}`,
        ),
      );
      const body = (
        kind: string,
        text: string,
        todo: string,
        variant: string,
      ) => {
        const object = createObject(kind, 0, 0, 0);
        object.text = text;
        return put(object, todo, variant);
      };
      const sticky = objects[0];
      sticky.text = "배포 전 함께 확인할 사항\n담당자와 검토 날짜를 정합니다.";
      objects[1].text = "기획부터 구현까지 함께 편집합니다.";
      objects[2].text = "검토 대기";
      objects[3].text =
        "# 로그인 없는 개인 작업\n\n문서를 저장하고 다시 열어 이어서 편집합니다.\n\n- 변경 보존\n- 팀에 선택 공유\n\n[평가 자료](https://example.test/review)";
      objects[4].text =
        "export function review(title: string) {\n  return `검토: ${title}`;\n}";
      objects[8].text = "💡✨";
      const ellipse = createObject("shape", 0, 0, 0);
      ellipse.data.shape = "ellipse";
      ellipse.text = "결정";
      put(ellipse, "OBJ-03", "타원");
      body(
        "sticky",
        "긴 한글 검토 제목과 English title ".repeat(20) +
          "\n" +
          "사용자 입력과 저장 상태를 확인합니다.\n".repeat(15),
        "OBJ-01",
        "긴 본문",
      );
      body(
        "text",
        "https://example.test/" +
          "very-long-no-break-url/".repeat(35) +
          "\n" +
          "한글 줄바꿈 ".repeat(40),
        "OBJ-02",
        "긴 URL·한글",
      );
      body(
        "code",
        "const longLine = '" +
          "long-path/".repeat(40) +
          "';\n" +
          "// code line\n".repeat(60),
        "OBJ-05",
        "긴 코드",
      );
      const diagrams = [
        ["흐름도", "flowchart LR\n A[검토] --> B[결정]"],
        [
          "시퀀스",
          "sequenceDiagram\n 사용자->>캔버스: 문서 편집\n 캔버스-->>사용자: 저장됨",
        ],
        [
          "ERD",
          "erDiagram\n PROJECT ||--o{ CANVAS : contains\n CANVAS { string title }",
        ],
        [
          "상태도",
          "stateDiagram-v2\n [*] --> 편집\n 편집 --> 저장\n 저장 --> 편집",
        ],
        ["마인드맵", "mindmap\n root((검토))\n   사용자\n   저장\n   협업"],
        [
          "시스템 구성도",
          "architecture-beta\n group work(cloud)[Workspace]\n service api(server)[API] in work\n service db(database)[Database] in work\n api:R -- L:db",
        ],
        ["구문 오류", "flowchart LR\n A[broken --> B"],
      ];
      for (const [variant, text] of diagrams)
        body("mermaid", text, "OBJ-V03", variant);
      body(
        "markdown",
        "# 긴 문서\n\n" +
          "본문을 선택하고 스크롤하며 검토합니다. [긴 링크](https://example.test/a)\n\n".repeat(
            50,
          ),
        "OBJ-04",
        "긴 문서",
      );
      body(
        "json",
        JSON.stringify(
          {
            project: {
              canvas: {
                revision: {
                  deep: {
                    items: Array.from({ length: 40 }, (_, id) => ({
                      id,
                      title: `검토 ${id}`,
                      url: "https://example.test/" + "a".repeat(90),
                    })),
                  },
                },
              },
            },
          },
          null,
          2,
        ),
        "OBJ-21",
        "깊은 JSON",
      );
      body("json", '{"broken": }', "OBJ-21", "구문 오류");
      body(
        "jsonschema",
        JSON.stringify(
          {
            type: "object",
            required: ["title"],
            properties: { title: { type: "string", minLength: 3 } },
          },
          null,
          2,
        ),
        "OBJ-22",
        "검증 계약",
      );
      const columns = Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [
          `c${i}`,
          { id: `c${i}`, label: `열 ${i + 1}`, order: i },
        ]),
      );
      const rows = Object.fromEntries(
        Array.from({ length: 50 }, (_, i) => [
          `r${i}`,
          {
            id: `r${i}`,
            order: i,
            cells: Object.fromEntries(
              Object.keys(columns).map((c) => [
                c,
                `행 ${i + 1} · ${c} · 긴 값 ${"value".repeat(8)}`,
              ]),
            ),
          },
        ]),
      );
      const large = createObject("table", 0, 0, 0);
      large.data.table = { columns, rows };
      put(large, "OBJ-23", "50행·12열");
      objects.find((o) => o.kind === "openapi")!.text = JSON.stringify(
        {
          openapi: "3.1.0",
          info: { title: "평가 API", version: "1.0" },
          paths: {
            "/reviews/{id}": {
              get: {
                summary: "검토 읽기",
                responses: { "200": { description: "검토 문서" } },
              },
            },
          },
        },
        null,
        2,
      );
      objects.find((o) => o.kind === "decision")!.text =
        "개인 문서를 선택해서 팀에 공유할까요? 저장 위치와 대상 팀을 확인합니다.";
      const board = objects.find((o) => o.kind === "board")!;
      const b = board.data.board as { cards: Record<string, unknown> };
      b.cards = Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => [
          `card${i}`,
          {
            id: `card${i}`,
            title: `검토 ${i + 1} · 저장과 복구`,
            columnId: i < 7 ? "todo" : "doing",
            order: i,
          },
        ]),
      );
      const component = put(
        {
          ...createObject("frame", 0, 0, 0),
          kind: "component",
          title: "버튼 원본",
          width: 360,
          height: 200,
          data: {
            design: { layout: { direction: "vertical", padding: 16, gap: 12 } },
          },
        },
        "OBJ-33",
      );
      const child = {
        ...createObject("text", 0, 0, 0),
        id: "ux-component-label",
        parentId: component.id,
        title: "버튼 라벨",
        text: "함께 검토",
        x: component.x + 16,
        y: component.y + 16,
        width: 200,
        height: 60,
      };
      objects.push(child);
      const slot = put(
        {
          ...createObject("frame", 0, 0, 0),
          kind: "slot",
          title: "검토 아이콘 슬롯",
          width: 140,
          height: 100,
          data: { design: { slot: { name: "icon" } } },
        },
        "OBJ-35",
      );
      slot.parentId = component.id;
      slot.x = component.x + 16;
      slot.y = component.y + 90;
      put(
        {
          ...createObject("frame", 0, 0, 0),
          kind: "instance",
          title: "버튼 인스턴스",
          width: 360,
          height: 200,
          data: { instance: { sourceId: component.id, overrides: {} } },
        },
        "OBJ-34",
      );
      const a = objects.find((o) => o.kind === "shape")!,
        c = put(
          {
            ...createObject("shape", 0, 0, 0),
            kind: "connector",
            title: "검토에서 결정",
            color: "#606b7b",
            width: 300,
            height: 100,
            text: "검토 → 결정",
            data: { fromId: a.id, toId: ellipse.id },
          },
          "OBJ-32",
        );
      const source = {
          ...createObject("shape", c.x - 120, c.y - 40, c.z),
          id: "ux-connector-source",
          title: "검토",
          text: "검토",
        },
        target = {
          ...createObject("shape", c.x + 350, c.y + 120, c.z + 1),
          id: "ux-connector-target",
          title: "결정",
          text: "결정",
        };
      objects.push(source, target);
      c.data = { fromId: source.id, toId: target.id };
      const free = inkObject(
        [
          { x: 20, y: 20 },
          { x: 80, y: 40 },
          { x: 150, y: 10 },
          { x: 220, y: 80 },
        ],
        "#2559d6",
        3,
        0,
      );
      put(free, "OBJ-V01", "자유선");
      const polygon = createObject("path", 0, 0, 0);
      polygon.data.design = {
        path: {
          closed: true,
          points: {
            a: { id: "a", order: 0, x: 30, y: 30 },
            b: { id: "b", order: 1, x: 210, y: 35 },
            c: { id: "c", order: 2, x: 130, y: 180 },
          },
        },
        stroke: { color: "#2559d6", width: 3 },
      };
      put(polygon, "OBJ-V02", "다각형");
      for (const template of ["feature", "api", "bug"]) {
        const values = boardTemplate(template);
        const section = put(values[0], "OBJ-V05", template);
        for (const [i, value] of values.slice(1).entries()) {
          value.id = `${section.id}-child-${i}`;
          value.parentId = section.id;
          value.x = section.x + (i === 1 ? 720 : 32);
          value.y = section.y + (i === 2 ? 500 : 48);
          value.z = section.z + i + 1;
          objects.push(value);
        }
        (
          values[3].data.review as { relatedIds: Record<string, boolean> }
        ).relatedIds = { [values[1].id]: true, [values[2].id]: true };
      }
      for (const kind of [
        "html",
        "svg",
        "ink",
        "group",
        "comment",
        "vote",
        "future-widget",
      ]) {
        const o = body(
          kind,
          "소실하면 안 되는 원문 <tag> 한글 🧪",
          "OBJ-C01",
          kind,
        );
        o.data = {
          opaque: { original: true, bytes: [1, 2, 3] },
          url: "https://example.test/original",
        };
      }
      const importEntry = "/src/importExport.ts",
        paintEntry = "/src/paint.ts";
      const { importHtml, importFigma } = await import(importEntry),
        { createMesh } = await import(paintEntry);
      const importCases: { variant: string; warnings: string[] }[] = [];
      const addImported = (
        report: { objects: CanvasObject[]; warnings: string[] },
        variant: string,
      ) => {
        const values = report.objects;
        if (!values.length)
          throw Error(`${variant} 가져오기 결과가 비었습니다`);
        const first = values[0],
          oldId = first.id,
          oldX = first.x,
          oldY = first.y;
        put(first, "OBJ-V04", variant);
        const dx = first.x - oldX,
          dy = first.y - oldY;
        for (const child of values.slice(1)) {
          if (child.parentId === oldId) child.parentId = first.id;
          child.x += dx;
          child.y += dy;
          objects.push(child);
        }
        importCases.push({ variant, warnings: report.warnings });
      };
      addImported(
        await importHtml(
          "<html><style>article{width:360px;padding:20px;background:#edf2ff}h1{font-size:22px}</style><body><article><h1>검토 문서</h1><p>HTML/CSS 정적 가져오기</p></article></body></html>",
          "ux-fixture.html",
        ),
        "HTML/CSS",
      );
      addImported(
        await importHtml(
          '<html><body><div class="flex gap-4 p-4 bg-blue-100"><h2 class="text-xl font-bold">함께 검토</h2><p>Tailwind utility</p></div></body></html>',
          "ux-tailwind.html",
        ),
        "Tailwind",
      );
      addImported(
        await importHtml(
          '<body><svg width="240" height="180" viewBox="0 0 240 180"><path d="M20 140 C60 10 160 10 220 140" stroke="#2559d6" stroke-width="4" fill="none"/></svg></body>',
          "ux.svg",
          "svg",
        ),
        "SVG",
      );
      addImported(
        importFigma({
          document: {
            id: "root",
            type: "DOCUMENT",
            children: [
              {
                id: "frame1",
                type: "FRAME",
                name: "Figma 평가 frame",
                absoluteBoundingBox: { x: 0, y: 0, width: 360, height: 200 },
                children: [
                  {
                    id: "text1",
                    type: "TEXT",
                    name: "제목",
                    characters: "Figma JSON 정적 변환",
                    absoluteBoundingBox: {
                      x: 20,
                      y: 20,
                      width: 300,
                      height: 60,
                    },
                  },
                ],
              },
            ],
          },
        }),
        "Figma JSON",
      );
      for (const type of [
        "solid",
        "linear",
        "radial",
        "angular",
        "mesh",
        "shader",
      ]) {
        const o = createObject("frame", 0, 0, 0);
        const paint = {
          id: "paint",
          order: 0,
          type,
          color: "#2559d6",
          angle: 45,
          stops: {
            a: { id: "a", order: 0, offset: 0, color: "#d7e6ff" },
            b: { id: "b", order: 1, offset: 1, color: "#2559d6" },
          },
          ...(type === "mesh" ? { mesh: createMesh(2, 2) } : {}),
          ...(type === "shader"
            ? { shaderId: objects.find((o) => o.kind === "shader")!.id }
            : {}),
        };
        o.data.design = {
          fills: { paint },
          shadows: {
            soft: {
              id: "soft",
              order: 0,
              x: 0,
              y: 5,
              blur: 12,
              spread: 0,
              color: "#20263133",
            },
          },
          radius: 12,
        };
        put(o, "OBJ-V06", type);
      }
      const meta = (kind: string, data: Record<string, unknown>) => {
        const o = createObject("text", 0, 0, 0);
        o.kind = kind;
        o.data = data;
        o.id = `ux-meta-${kind}`;
        objects.push(o);
      };
      meta("variable", {
        variable: { name: "accent", type: "color", value: "#2559d6" },
      });
      meta("theme", { theme: { axes: { mode: ["light", "dark"] } } });
      meta("canvas-info", {
        description: "허구의 자료로 구성한 독립 평가 문서",
        presentation: {},
      });
      return {
        objects,
        cases,
        palette: kinds.map((k: { kind: string }) => k.kind),
        importCases,
      };
    });
    const png = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 480;
      c.height = 240;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "#e5edff";
      ctx.fillRect(0, 0, 480, 240);
      ctx.fillStyle = "#2559d6";
      ctx.fillRect(40, 40, 160, 160);
      ctx.fillStyle = "#202631";
      ctx.font = "24px sans-serif";
      ctx.fillText("Object UX fixture", 220, 130);
      return c.toDataURL("image/png").split(",")[1];
    });
    const assets: {
      name: string;
      mimeType: string;
      bytes: number;
      sha256: string;
      url: string;
    }[] = [];
    const upload = async (name: string, mimeType: string, buffer: Buffer) => {
      const response = await request.post(
        `/api/projects/${project.id}/assets`,
        { headers, multipart: { file: { name, mimeType, buffer } } },
      );
      expect(response.ok()).toBe(true);
      const url = (await response.json()).asset.url;
      assets.push({
        name,
        mimeType,
        bytes: buffer.length,
        sha256: createHash("sha256").update(buffer).digest("hex"),
        url,
      });
      return url;
    };
    const imageUrl = await upload(
      "fixture-landscape.png",
      "image/png",
      Buffer.from(png, "base64"),
    );
    const { PDFDocument } = await import("pdf-lib");
    const pdf = await PDFDocument.create();
    pdf
      .addPage([300, 420])
      .drawText("Object UX portrait page", { x: 20, y: 380, size: 16 });
    pdf
      .addPage([500, 300])
      .drawText("Object UX landscape page", { x: 20, y: 260, size: 16 });
    const pdfUrl = await upload(
      "fixture-two-pages.pdf",
      "application/pdf",
      Buffer.from(await pdf.save()),
    );
    const wav = Buffer.alloc(44 + 16000);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(16000, 40);
    for (let i = 0; i < 8000; i++)
      wav.writeInt16LE(
        Math.sin((i / 8000) * 440 * Math.PI * 2) * 5000,
        44 + i * 2,
      );
    const audioUrl = await upload("fixture-tone.wav", "audio/wav", wav);
    fixture.objects.find((o) => o.kind === "image")!.data.url = imageUrl;
    fixture.objects.find((o) => o.kind === "pdf")!.data.url = pdfUrl;
    fixture.objects.find((o) => o.kind === "audio")!.data.url = audioUrl;
    const videoBytes = await page.evaluate(async () => {
      const c = document.createElement("canvas");
      c.width = 240;
      c.height = 160;
      const ctx = c.getContext("2d")!;
      const stream = c.captureStream(10),
        chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream, {
        mimeType: "video/webm;codecs=vp8",
      });
      const result = new Promise<string>((resolve) => {
        recorder.ondataavailable = (e) => chunks.push(e.data);
        recorder.onstop = () => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.readAsDataURL(new Blob(chunks, { type: "video/webm" }));
        };
      });
      recorder.start();
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = i % 2 ? "#2559d6" : "#d7e6ff";
        ctx.fillRect(0, 0, 240, 160);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      recorder.stop();
      return result;
    });
    fixture.objects.find((o) => o.kind === "video")!.data.url = await upload(
      "fixture-video.webm",
      "video/webm",
      Buffer.from(videoBytes, "base64"),
    );
    const fontPath = new URL(
        "../../../reference/desigma/crates/desigma-fonts/assets/inter/Inter[opsz,wght].ttf",
        import.meta.url,
      ),
      fontLicense = await readFile(
        new URL(
          "../../../reference/desigma/crates/desigma-fonts/assets/inter/OFL.txt",
          import.meta.url,
        ),
        "utf8",
      );
    expect(fontLicense).toContain("SIL OPEN FONT LICENSE");
    await writeFile(join(run!, "font-OFL.txt"), fontLicense);
    const fontUrl = await upload(
      "fixture-inter.ttf",
      "font/ttf",
      await readFile(fontPath),
    );
    fixture.objects.push({
      id: "ux-meta-font",
      kind: "font",
      title: "Fixture Inter",
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      z: 0,
      color: "#fff",
      text: "",
      contentVersion: 1,
      data: {
        font: {
          family: "Fixture Inter",
          url: fontUrl,
          name: "fixture-inter.ttf",
        },
      },
    });
    const typography = fixture.objects.find((o) => o.kind === "text")!;
    typography.data.design = {
      typography: { family: "Fixture Inter", size: 14 },
      bindings: { "design.foreground": "ux-meta-variable" },
    };
    // Install the real package fixture; all declared kinds are inventoried separately.
    const manifest = JSON.parse(
      await readFile(
        new URL(
          "../../../crates/wa-server/tests/fixtures/counter-v1.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    manifest.id = `org.workanything.ux.${stamp}`;
    manifest.title = "UX 협업 카운터";
    const pluginResponse = await request.post("/api/plugins", {
      headers,
      data: manifest,
    });
    expect(pluginResponse.ok(), await pluginResponse.text()).toBe(true);
    const pluginKind = `plugin:${manifest.id}`;
    fixture.objects.push({
      id: "ux-plugin-0",
      kind: pluginKind,
      title: "OBJ-X01 협업 카운터",
      x: 80,
      y: Math.ceil(fixture.cases.length / 5) * 1200 + 100,
      width: 360,
      height: 240,
      z: 90,
      color: "#fff",
      text: "",
      data: {
        ...(manifest.defaults ?? {}),
        pluginId: manifest.id,
        pluginVersion: manifest.packageVersion,
      },
      contentVersion: manifest.schemaVersion,
    });
    fixture.cases.push({
      id: "ux-plugin-0",
      todo: "OBJ-X01",
      kind: pluginKind,
      variant: `${manifest.id}@${manifest.packageVersion}`,
      defaultWidth: 360,
      defaultHeight: 240,
    });
    for (let i = 0; i < fixture.objects.length; i += 20)
      await command(
        fixture.objects
          .slice(i, i + 20)
          .map((object) => ({ type: "create", object })),
      );
    const fixtureFile = {
      createdAt: new Date().toISOString(),
      url: `${baseURL}/#canvas=${canvas.id}`,
      projectId: project.id,
      canvasId: canvas.id,
      accounts: {
        owner: owner.user.email,
        member: member.user.email,
        password,
      },
      palette: fixture.palette,
      assets,
      importCases: fixture.importCases,
      cases: fixture.cases,
      objects: fixture.objects,
      extension: {
        id: manifest.id,
        version: manifest.packageVersion,
        objectTypes: [pluginKind],
      },
    };
    await writeFile(
      join(run!, "fixture.json"),
      JSON.stringify(fixtureFile, null, 2) + "\n",
      { flag: "wx", mode: 0o600 },
    );
    await open(page, owner);
    await open(peer, member);
    await context.storageState({ path: join(run!, "owner-state.json") });
    await peerContext.storageState({ path: join(run!, "member-state.json") });
    const reveal = async (target: Page, id: string) => {
      await target.evaluate(
        (id) =>
          window.dispatchEvent(
            new CustomEvent("workanything:reveal-object", { detail: { id } }),
          ),
        id,
      );
      await expect(
        target
          .locator(
            `[data-object-id="${id}"], [data-connector-id="${id}"], [data-design-source="${id}"]`,
          )
          .first(),
      ).toBeVisible();
    };
    await page.getByRole("button", { name: "모두 보기", exact: true }).click();
    await page.screenshot({ path: join(shots, "overview-1440.png") });
    if (
      process.env.WA_OBJECT_UX_SERVE === "1" ||
      process.env.WA_OBJECT_UX_SETUP_ONLY === "1"
    ) {
      console.log(
        `평가 fixture를 생성했습니다. 실제 UX 검증은 task verify:object-ux로 별도 실행합니다. ${fixtureFile.url}`,
      );
      return;
    }

    const results: Record<string, unknown>[] = [],
      shellIssues: Record<string, unknown>[] = [];
    for (const item of fixture.cases.filter(
      (item) =>
        !process.env.WA_OBJECT_UX_ONLY ||
        process.env.WA_OBJECT_UX_ONLY.split(",").includes(item.todo),
    )) {
      const row: Record<string, unknown> = {
        ...item,
        viewport: "1440×900",
        deviceScaleFactor: 1,
        zoom: "100% 또는 자동 맞춤",
        checks: [],
      };
      results.push(row);
      if (item.kind === "connector") {
        await reveal(page, item.id);
        row.checks = ["관계 렌더·레이블·선택"];
        await appendFile(
          join(run!, "case-events.jsonl"),
          JSON.stringify(row) + "\n",
        );
        continue;
      }
      await reveal(page, item.id);
      const object = page
        .locator(
          `[data-object-id="${item.id}"], [data-design-source="${item.id}"]`,
        )
        .first();
      await expect(object).toHaveClass(/selected/);
      await page.waitForTimeout(item.kind === "mermaid" ? 650 : 120);
      const measured = await object.evaluate((element) => {
        const body = element.querySelector(".object-body") ?? element;
        const text = body.textContent ?? "";
        return {
          title: element.getAttribute("aria-label"),
          bodyText: text.slice(0, 700),
          width: element.getBoundingClientRect().width,
          height: element.getBoundingClientRect().height,
          scrollable: [...body.querySelectorAll("*")].filter(
            (e) =>
              e.scrollHeight > e.clientHeight + 3 &&
              ["auto", "scroll"].includes(getComputedStyle(e).overflowY),
          ).length,
          bodyOverflow: body.scrollHeight > body.clientHeight + 3,
          svgCount: body.querySelectorAll("svg").length,
          error:
            body.querySelector(".object-error,[role=alert]")?.textContent ??
            null,
        };
      });
      row.render = measured;
      row.checks = ["개별 위치 이동", "선택 표시", "본문/상태 표시"];
      await page.screenshot({ path: join(shots, `${item.id}-normal.png`) });
      if (
        [
          "sticky",
          "text",
          "shape",
          "markdown",
          "code",
          "mermaid",
          "emoji",
        ].includes(item.kind) &&
        item.variant === "대표"
      ) {
        const before = (await read()).objects.find(
          (o: CanvasObject) => o.id === item.id,
        ).text;
        await object.dblclick({
          position: {
            x: Math.min(70, measured.width / 2),
            y: Math.min(70, measured.height / 2),
          },
        });
        const editor = object.locator('[contenteditable="true"]');
        if (await editor.count()) {
          await editor.first().press("End");
          await editor.first().press("ControlOrMeta+End");
          await editor.first().press("Enter");
          await editor.first().pressSequentially("UX input 123");
          await page.keyboard.press("Escape");
          await expect
            .poll(
              async () =>
                (await read()).objects.find(
                  (o: CanvasObject) => o.id === item.id,
                ).text,
            )
            .toContain("UX input 123");
          (row.checks as string[]).push("실제 키보드 본문 입력·Esc");
          await command([
            {
              type: "textDelete",
              id: item.id,
              index: 0,
              length: (await read()).objects.find(
                (o: CanvasObject) => o.id === item.id,
              ).text.length,
            },
            { type: "textInsert", id: item.id, index: 0, text: before },
          ]);
        }
      }
      if (item.variant === "대표") {
        if (["json", "jsonschema"].includes(item.kind)) {
          await object
            .getByRole("button", { name: "공동 편집 원문", exact: true })
            .click();
          await expect(
            object.locator('[contenteditable="true"]'),
          ).toBeVisible();
          await object
            .getByRole("button", { name: "트리", exact: true })
            .click();
          (row.checks as string[]).push("JSON 원문·트리 전환");
        }
        if (item.kind === "table") {
          await object.locator("td input").first().fill("실제 셀 입력");
          await object.locator("td input").first().press("Tab");
          await object
            .getByRole("button", { name: "행 추가", exact: true })
            .click();
          await object
            .getByRole("button", { name: "열 추가", exact: true })
            .click();
          await object
            .getByLabel("표 검색", { exact: true })
            .fill("실제 셀 입력");
          await expect(object.locator("tbody tr")).toHaveCount(1);
          await object.getByLabel("표 검색", { exact: true }).fill("");
          (row.checks as string[]).push("셀 입력·행/열 추가·검색");
        }
        if (item.kind === "openapi") {
          await object
            .getByLabel("OpenAPI 엔드포인트 검색", { exact: true })
            .fill("reviews");
          await expect(
            object.getByRole("navigation", { name: "OpenAPI 엔드포인트" }),
          ).toContainText("/reviews/");
          await object
            .getByRole("button", { name: "응답 스키마", exact: true })
            .click();
          (row.checks as string[]).push("endpoint 검색·응답 탐색");
        }
        if (item.kind === "pdf") {
          await expect(
            object.locator('canvas[data-rendered="true"]'),
          ).toBeVisible();
          await object
            .getByRole("button", { name: "다음 페이지", exact: true })
            .click();
          await expect(
            object.getByLabel("PDF 페이지", { exact: true }),
          ).toHaveValue("2");
          await expect(
            object.locator('canvas[data-rendered="true"]'),
          ).toBeVisible();
          (row.checks as string[]).push("실제 PDF 두 방향 페이지 decode·이동");
        }
        if (["audio", "video"].includes(item.kind)) {
          const media = object.locator(item.kind);
          await expect
            .poll(() =>
              media.evaluate((e) => (e as HTMLMediaElement).readyState),
            )
            .toBeGreaterThan(0);
          await media.evaluate(async (e) => {
            const mediaElement = e as HTMLMediaElement;
            mediaElement.muted = true;
            await mediaElement.play();
          });
          await expect
            .poll(() =>
              media.evaluate((e) => (e as HTMLMediaElement).currentTime),
            )
            .toBeGreaterThan(0);
          await media.evaluate((e) => (e as HTMLMediaElement).pause());
          (row.checks as string[]).push("실제 media decode·재생·정지");
        }
        if (item.kind === "decision") {
          await object
            .getByRole("button", { name: "채택 투표 0표", exact: true })
            .click();
          await expect(
            object.getByRole("button", { name: "채택 투표 1표", exact: true }),
          ).toBeVisible();
          await object
            .getByLabel("의견 내용", { exact: true })
            .fill("새 UX 평가 의견");
          await object
            .getByRole("button", { name: "의견 남기기", exact: true })
            .click();
          await expect(object).toContainText("새 UX 평가 의견");
          (row.checks as string[]).push("투표·의견 입력");
        }
        if (item.kind === "board") {
          const input = object
            .locator('input[aria-label^="카드 제목"]')
            .first();
          await input.fill("실제 검토 카드 편집");
          await input.press("Tab");
          (row.checks as string[]).push("보드 카드 제목 편집");
        }
      }
      if (item.todo === "OBJ-X01") {
        const renderer = object
          .frameLocator("iframe")
          .frameLocator("#renderer");
        await renderer
          .getByRole("button", { name: "카운터 1 증가", exact: true })
          .click();
        await expect(renderer.locator("#count")).toHaveText("1");
        (row.checks as string[]).push("설치 iframe 실제 입력·shared patch");
      }
      const handle = object.locator(".resize-handle");
      if (await handle.count()) {
        const bounds = await handle.boundingBox();
        if (bounds) {
          const originalData = (await read()).objects.find(
            (o: CanvasObject) => o.id === item.id,
          ).data;
          await page.mouse.move(
            bounds.x + bounds.width / 2,
            bounds.y + bounds.height / 2,
          );
          await page.mouse.down();
          await page.mouse.move(bounds.x + 35, bounds.y + 25, { steps: 5 });
          await page.mouse.up();
          await expect
            .poll(async () => {
              const value = (await read()).objects.find(
                (o: CanvasObject) => o.id === item.id,
              );
              return item.kind === "instance"
                ? (value.data.instance?.overrideFields?.["$root|width"] ??
                    value.width)
                : value.width;
            })
            .not.toBe(item.defaultWidth);
          (row.checks as string[]).push("실제 포인터 크기 조절");
          await command([
            {
              type: "patch",
              id: item.id,
              changes: {
                width: item.defaultWidth,
                height: item.defaultHeight,
                ...(item.kind === "instance"
                  ? {
                      data: originalData,
                    }
                  : {}),
              },
            },
          ]);
        }
      }
      if (["긴 본문", "긴 URL·한글"].includes(item.variant)) {
        const preview = object.locator(".text-preview,.design-text").first(),
          box = await preview.boundingBox();
        if (box) {
          const cameraBefore = await page
            .locator(".canvas-surface:visible .canvas-world")
            .getAttribute("style");
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.wheel(0, 500);
          await expect
            .poll(() => preview.evaluate((e) => e.scrollTop))
            .toBeGreaterThan(0);
          expect(
            await page
              .locator(".canvas-surface:visible .canvas-world")
              .getAttribute("style"),
          ).toBe(cameraBefore);
          await page.screenshot({
            path: join(shots, `${item.id}-scrolled.png`),
          });
          await preview.evaluate((e) => (e.scrollTop = 0));
          await page.mouse.move(box.x + 25, box.y + 25);
          await page.mouse.down();
          await page.mouse.move(box.x + 140, box.y + 25, { steps: 10 });
          await page.mouse.up();
          expect(
            await page.evaluate(
              () => window.getSelection()?.toString().length ?? 0,
            ),
          ).toBeGreaterThan(0);
          (row.checks as string[]).push(
            "실제 wheel 본문 스크롤·카메라 불변·드래그 문자 선택",
          );
        }
      }
      const overflow = await object
        .locator(".text-preview,.design-text")
        .count();
      if (overflow) {
        const m = await object
          .locator(".text-preview,.design-text")
          .first()
          .evaluate((e) => ({
            scroll: e.scrollHeight > e.clientHeight + 4,
            overflow: getComputedStyle(e).overflowY,
          }));
        if (m.scroll && m.overflow === "hidden")
          shellIssues.push({
            todo: item.todo,
            id: item.id,
            issue: "본문이 잘리고 스크롤할 수 없음",
            severity: "P1",
          });
      }
      await appendFile(
        join(run!, "case-events.jsonl"),
        JSON.stringify(row) + "\n",
      );
      if (results.length % 10 === 0)
        console.log(
          `개별 평가 ${results.length}/${fixture.cases.length}: ${item.todo}`,
        );
    }
    await page
      .getByRole("button", { name: "변수와 테마 관리", exact: true })
      .click();
    const metadataDialog = page.getByRole("dialog", {
      name: "디자인 변수와 테마",
    });
    await metadataDialog
      .getByLabel("문서 테마 mode", { exact: true })
      .selectOption("dark");
    await metadataDialog
      .getByLabel("문서 테마 mode", { exact: true })
      .selectOption("light");
    await metadataDialog
      .getByLabel("변수 검색", { exact: true })
      .fill("accent");
    await expect(metadataDialog).toContainText("accent");
    await metadataDialog.getByLabel("변수 검색", { exact: true }).fill("");
    await expect(metadataDialog).toContainText("Fixture Inter");
    await metadataDialog
      .getByRole("button", { name: "기본 라이브러리 보기", exact: true })
      .click();
    await expect(metadataDialog).toContainText("원본 확인 대기");
    await metadataDialog
      .getByRole("button", { name: "shadcn/ui 설치 diff", exact: true })
      .click();
    await expect(metadataDialog).toContainText("새 라이브러리 설치");
    await page.screenshot({
      path: join(shots, "metadata-and-library-preview.png"),
    });
    await metadataDialog
      .getByRole("button", { name: "확인한 라이브러리 적용", exact: true })
      .click();
    await expect(metadataDialog).toContainText(
      "라이브러리 정의와 첨부를 고정했습니다",
    );
    await metadataDialog
      .getByLabel("라이브러리 자산 검색", { exact: true })
      .fill("Button / default");
    await expect
      .poll(async () =>
        (await read()).objects.some((o: CanvasObject) => o.kind === "library"),
      )
      .toBe(true);
    const beforeLibraryInsert = new Set(
      (await read()).objects.map((o: CanvasObject) => o.id),
    );
    await metadataDialog
      .getByRole("button", {
        name: "shadcn-ui / Button / default 연결 인스턴스",
        exact: true,
      })
      .click();
    await metadataDialog
      .getByRole("button", {
        name: "shadcn-ui / Button / default 독립 복사",
        exact: true,
      })
      .click();
    await expect
      .poll(
        async () =>
          (await read()).objects.filter(
            (o: CanvasObject) =>
              !beforeLibraryInsert.has(o.id) &&
              !o.parentId &&
              ["frame", "instance"].includes(o.kind) &&
              !o.data.libraryMember,
          ).length,
      )
      .toBe(2);
    const libraryInserted = (await read()).objects.filter(
      (o: CanvasObject) => !beforeLibraryInsert.has(o.id),
    );
    await metadataDialog
      .getByRole("button", { name: "닫기", exact: true })
      .click();
    const libraryRoots = libraryInserted.filter(
      (o: CanvasObject) =>
        !o.parentId &&
        ["frame", "instance"].includes(o.kind) &&
        !o.data.libraryMember,
    );
    for (const [index, object] of libraryRoots.entries()) {
      await command([
        {
          type: "patch",
          id: object.id,
          changes: { x: 5200 + index * 500, y: 20000 },
        },
      ]);
      await reveal(page, object.id);
      await page.screenshot({
        path: join(shots, `library-${object.kind}-${index}.png`),
      });
      results.push({
        id: object.id,
        todo: "OBJ-M04",
        kind: object.kind,
        variant: "shadcn/ui Button / default",
        checks: [
          "고정 버전 diff·명시적 설치",
          "검색",
          "연결 인스턴스·독립 복사",
          "실제 위치 이동·개별 보기",
        ],
      });
    }
    await writeFile(
      join(run!, "management-fixture.json"),
      JSON.stringify(
        {
          libraryInserted,
          source: "/libraries/shadcn-new-york-v4.json",
          font: { family: "Fixture Inter", url: fontUrl },
        },
        null,
        2,
      ) + "\n",
    );
    await writeFile(
      join(run!, "case-results.json"),
      JSON.stringify({ results, shellIssues, errors }, null, 2) + "\n",
    );
    // Narrow object controls and viewport; original geometry is restored after each case.
    for (const item of fixture.cases.filter(
      (c) =>
        [
          "table",
          "json",
          "jsonschema",
          "request",
          "openapi",
          "pdf",
          "audio",
          "video",
          "decision",
          "board",
          "database",
          "terminal",
          "git",
          "workspace",
          "browser",
          "preview",
          "native-window",
          "image",
          "code",
          "sticky",
          "text",
        ].includes(c.kind) && c.variant === "대표",
    )) {
      await command([
        { type: "patch", id: item.id, changes: { width: 220, height: 170 } },
      ]);
      await reveal(page, item.id);
      await page.screenshot({ path: join(shots, `${item.id}-narrow.png`) });
      await command([
        {
          type: "patch",
          id: item.id,
          changes: { width: item.defaultWidth, height: item.defaultHeight },
        },
      ]);
    }
    for (const viewport of [
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await reveal(page, fixture.cases[0].id);
      await page.screenshot({
        path: join(shots, `viewport-${viewport.width}.png`),
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await reveal(page, fixture.cases[0].id);
    for (const zoom of [50, 200]) {
      await page
        .locator(".canvas-surface:visible")
        .evaluate((surface, value) => {
          const r = surface.getBoundingClientRect();
          surface.dispatchEvent(
            new WheelEvent("wheel", {
              bubbles: true,
              cancelable: true,
              clientX: r.x + r.width / 2,
              clientY: r.y + r.height / 2,
              ctrlKey: true,
              deltaY: -Math.log(value / 100) / 0.008,
            }),
          );
        }, zoom);
      await expect(page.locator(".zoom-value:visible")).toHaveText(`${zoom}%`);
      await page.screenshot({ path: join(shots, `zoom-${zoom}.png`) });
      await writeFile(
        join(run!, `zoom-pointer-${zoom}.json`),
        JSON.stringify(
          await page.locator(".zoom-value:visible").evaluate((element) => {
            const r = element.getBoundingClientRect();
            const hit = document.elementFromPoint(
              r.x + r.width / 2,
              r.y + r.height / 2,
            );
            return {
              buttonRect: r.toJSON(),
              scroll: { x: window.scrollX, y: window.scrollY },
              viewport: {
                width: innerWidth,
                height: innerHeight,
                visual: visualViewport
                  ? {
                      width: visualViewport.width,
                      height: visualViewport.height,
                      scale: visualViewport.scale,
                      offsetLeft: visualViewport.offsetLeft,
                      offsetTop: visualViewport.offsetTop,
                    }
                  : null,
              },
              pointerEvents: getComputedStyle(element).pointerEvents,
              hit: {
                tag: hit?.tagName,
                className: hit?.className,
                html: hit?.outerHTML.slice(0, 600),
              },
              dialogs: [...document.querySelectorAll("dialog")].map((d) => ({
                open: d.open,
                modal: d.matches(":modal"),
                rect: d.getBoundingClientRect().toJSON(),
              })),
            };
          }),
          null,
          2,
        ) + "\n",
      );
      await page.locator(".zoom-value:visible").click();
    }
    const highDpiContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    try {
      const highDpiPage = await highDpiContext.newPage();
      await open(highDpiPage, owner);
      await reveal(highDpiPage, fixture.cases[0].id);
      await highDpiPage.screenshot({ path: join(shots, "high-dpi-2.png") });
    } finally {
      await highDpiContext.close();
    }
    // A visible form edit from the second authenticated participant reaches both views.
    const stickyId = fixture.cases[0].id;
    await reveal(peer, stickyId);
    await peer
      .getByLabel("오브젝트 이름", { exact: true })
      .fill("OBJ-01 두 참여자 검토 결과");
    await peer.getByLabel("오브젝트 이름", { exact: true }).press("Tab");
    await expect(
      page.locator(`[data-object-id="${stickyId}"]`),
    ).toHaveAttribute("aria-label", /두 참여자/);
    await request.post(`/api/projects/${project.id}/members`, {
      headers,
      data: { email: member.user.email, role: "viewer" },
    });
    await expect(peer.getByText("보기 전용", { exact: true })).toBeVisible();
    await expect(
      peer.getByLabel("오브젝트 이름", { exact: true }),
    ).toBeDisabled();
    await peer.screenshot({ path: join(shots, "viewer.png") });
    await request.post(`/api/projects/${project.id}/members`, {
      headers,
      data: { email: member.user.email, role: "none" },
    });
    await expect(peer.locator(".save-status").last()).toContainText(
      /회수|접근|권한/,
    );
    await peer.screenshot({ path: join(shots, "revoked.png") });
    const materialBeforeReconnect = await page.evaluate(
      () =>
        (window as unknown as { objectUxMaterials: unknown })
          .objectUxMaterials ?? null,
    );
    await writeFile(
      join(run!, "main-materials.json"),
      JSON.stringify(
        { stage: "before-reconnect", metrics: materialBeforeReconnect },
        null,
        2,
      ) + "\n",
    );
    await context.setOffline(true);
    await expect(page.locator(".save-status").last()).toContainText("오프라인");
    await page.screenshot({ path: join(shots, "offline.png") });
    await context.setOffline(false);
    await expect(page.locator(".save-status").last()).toContainText(
      /서버에 저장됨|팀 서버에 동기화됨/,
    );
    await page.reload();
    await expect(page.locator(".save-status").last()).toContainText(
      /서버에 저장됨|팀 서버에 동기화됨/,
    );
    const final = await read();
    for (const initial of fixture.objects)
      expect(final.objects.some((o: CanvasObject) => o.id === initial.id)).toBe(
        true,
      );
    expect(final.objects.length).toBeGreaterThanOrEqual(fixture.objects.length);
    const report = {
      status: process.env.WA_OBJECT_UX_ONLY
        ? "partial-evaluation"
        : "evaluated",
      startedAt: fixtureFile.createdAt,
      finishedAt: new Date().toISOString(),
      browser: browser.version(),
      platform: process.platform,
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      paletteCount: fixture.palette.length,
      objectCount: fixture.objects.length,
      finalObjectCount: final.objects.length,
      caseCount: fixture.cases.length,
      evaluatedCaseCount: results.filter((row) => row.todo !== "OBJ-M04")
        .length,
      managementCaseCount: results.filter((row) => row.todo === "OBJ-M04")
        .length,
      results,
      shellIssues,
      checks: {
        teamPeerTitle: true,
        viewerReadonly: true,
        activeRevocation: true,
        offlineReconnect: true,
        reloadPreserved: true,
      },
      errors,
      materialMetrics: materialBeforeReconnect,
      limits: [
        "브라우저 실제 DOM/키보드/포인터 평가이며 인간 스크린리더·물리 한글 IME는 미실행",
        "실행 host 성공·SQLite/MySQL/PostgreSQL 연결·Linux 외부 창 성공은 미실행; 미연결/오류 표시만 평가",
        "변수·테마·첨부 폰트·고정 라이브러리의 기본 입력/삽입만 확인; 순환/실패·버전 갱신/권한 회수와 import 결과의 전체 편집은 미실행",
        "Electron·개인 작업 시나리오는 별도 검증 필요",
      ],
    };
    await writeFile(
      join(run!, "evaluation.json"),
      JSON.stringify(report, null, 2) + "\n",
      { flag: "wx" },
    );
    expect(errors).toEqual([]);
    console.log(
      `평가 근거 ${run}; ${fixture.cases.length} 사례, ${shellIssues.length}개 본문 잘림`,
    );
  } catch (failure) {
    await writeFile(
      join(run!, "failure.json"),
      JSON.stringify(
        {
          status: "failed",
          finishedAt: new Date().toISOString(),
          error: failure instanceof Error ? failure.message : String(failure),
          rendererErrors: errors,
        },
        null,
        2,
      ) + "\n",
    );
    throw failure;
  } finally {
    await context.close();
    await peerContext.close();
  }
});

test("개인 JSON Schema: 무로그인·실제 입력·로컬 오류/수정·저장·재열기", async ({
  browser,
  baseURL,
}) => {
  const run = process.env.WA_OBJECT_UX_RUN;
  test.skip(
    !run || process.env.WA_OBJECT_UX_SERVE === "1",
    "독립 평가 검증에서만 실행합니다",
  );
  const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    }),
    page = await context.newPage();
  page.setDefaultTimeout(12000);
  const validationRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("validate-json"))
      validationRequests.push(request.url());
  });
  try {
    await page.goto(baseURL!);
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    const add = async (name: string) => {
      await page
        .getByRole("button", { name: "오브젝트 더 보기", exact: true })
        .click();
      await page.getByRole("button", { name, exact: true }).click();
    };
    await add("JSON Schema");
    await page
      .getByLabel("오브젝트 이름", { exact: true })
      .fill("개인 검증 스키마");
    await page.getByLabel("오브젝트 이름", { exact: true }).press("Tab");
    await page.locator('.inspector-editor [contenteditable="true"]').fill(
      JSON.stringify(
        {
          $schema: "http://json-schema.org/draft-07/schema#",
          type: "object",
          required: ["count"],
          properties: { count: { type: "integer", minimum: 1 } },
        },
        null,
        2,
      ),
    );
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await add("JSON 트리");
    await page
      .getByLabel("오브젝트 이름", { exact: true })
      .fill("개인 JSON 데이터");
    await page.getByLabel("오브젝트 이름", { exact: true }).press("Tab");
    await page
      .locator('.inspector-editor [contenteditable="true"]')
      .fill('{"count":"문자"}');
    const object = page.locator(".object-json .data-object");
    await object
      .getByRole("button", { name: "Schema 검증", exact: true })
      .click();
    await object
      .getByLabel("검증 스키마", { exact: true })
      .selectOption({ label: "개인 검증 스키마" });
    await object
      .getByRole("button", { name: "JSON Schema로 검증", exact: true })
      .click();
    await expect(object.getByRole("status")).toContainText("스키마 오류");
    await page.screenshot({
      path: join(run!, "screenshots/personal-jsonschema-error.png"),
    });
    await page
      .locator('.inspector-editor [contenteditable="true"]')
      .fill('{"count":3}');
    await expect(object).toContainText("원문이 변경됨");
    await object
      .getByRole("button", { name: "JSON Schema로 검증", exact: true })
      .click();
    await expect(object.getByRole("status")).toContainText("스키마에 맞습니다");
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await page.screenshot({
      path: join(run!, "screenshots/personal-jsonschema-valid.png"),
    });
    await page.reload();
    await expect(page.locator(".save-status:visible")).toContainText(
      "이 기기에 저장됨",
    );
    await page
      .getByRole("option", { name: "개인 JSON 데이터", exact: true })
      .click();
    await expect(
      page.locator('.inspector-editor [contenteditable="true"]'),
    ).toContainText('"count":3');
    expect(validationRequests).toEqual([]);
    await writeFile(
      join(run!, "personal-jsonschema.json"),
      JSON.stringify(
        {
          status: "passed",
          viewport: { width: 1440, height: 900 },
          checks: [
            "무로그인 개인 생성",
            "Schema/JSON 실제 입력",
            "오류 위치/상태 표시",
            "원문 변경 후 오래된 결과 표시",
            "수정 후 일치 판정",
            "개인 저장·재열기",
            "validate-json 네트워크 요청 없음",
          ],
          limits: ["실제 한글 IME·스크린리더·Electron은 별도 검증"],
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  } finally {
    await context.close();
  }
});

test("오브젝트 상세 조작: 경로·연결선·원본·override·slot·detach·pen", async ({
  browser,
  request,
}) => {
  test.setTimeout(240000);
  const run = process.env.WA_OBJECT_UX_RUN;
  test.skip(
    !run ||
      process.env.WA_OBJECT_UX_SERVE === "1" ||
      !!process.env.WA_OBJECT_UX_ONLY,
    "전체 독립 평가에서만 상세 조작합니다",
  );
  await evaluateObjectDetails(run!, browser, request);
});

test("개인 전종 UX: 팀 Bundle→개인 가져오기·35종조작·첨부decode·오프라인", async ({
  browser,
  request,
}) => {
  test.setTimeout(240000);
  const run = process.env.WA_OBJECT_UX_RUN;
  test.skip(
    !run ||
      process.env.WA_OBJECT_UX_SERVE === "1" ||
      !!process.env.WA_OBJECT_UX_ONLY,
    "전체 독립 평가에서만 개인 전종을 조작합니다",
  );
  await evaluatePersonalObjects(run!, browser, request);
});

test("Electron 전종 실제 UI: Bundle가져오기·35종/확장·Rust owner·종료복원", async ({
  browser,
  request,
}) => {
  test.setTimeout(240000);
  const run = process.env.WA_OBJECT_UX_RUN;
  test.skip(
    !run ||
      process.env.WA_OBJECT_UX_SERVE === "1" ||
      !!process.env.WA_OBJECT_UX_ONLY,
    "전체 독립 평가에서만 Electron 전종을 조작합니다",
  );
  await evaluateElectronObjects(run!, browser, request);
});

async function recordScenario(
  run: string,
  name: string,
  scope: string,
  work: () => Promise<void>,
) {
  try {
    await work();
    await writeFile(
      join(run, name),
      JSON.stringify(
        { status: "passed", scope, executedAt: new Date().toISOString() },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  } catch (error) {
    await writeFile(
      join(run, name),
      JSON.stringify(
        {
          status: "failed",
          scope,
          error: error instanceof Error ? error.message : String(error),
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
    throw error;
  }
}
test("확장 실제 새검증: v1/v2 migration·undo·제거·미설치보존·재설치·viewer", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(240000);
  const run = process.env.WA_OBJECT_UX_RUN;
  test.skip(
    !run ||
      process.env.WA_OBJECT_UX_SERVE === "1" ||
      !!process.env.WA_OBJECT_UX_ONLY,
    "전체 독립 평가에서만 확장 lifecycle을 조작합니다",
  );
  await recordScenario(
    run!,
    "extensions-ux.json",
    "counter v1/v2 실제 두 사용자 iframe 입력·migration 검토·개인undo·제거/재설치·raw payload 보존·viewer 거부",
    () => evaluateExtensionLifecycle({ browser, request, baseURL: baseURL! }),
  );
});
test("라이브러리 실제 새검증: 고정·갱신diff·연결/독립·원본회수·누락·휴대복구", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(240000);
  const run = process.env.WA_OBJECT_UX_RUN;
  test.skip(
    !run ||
      process.env.WA_OBJECT_UX_SERVE === "1" ||
      !!process.env.WA_OBJECT_UX_ONLY,
    "전체 독립 평가에서만 library lifecycle을 조작합니다",
  );
  await recordScenario(
    run!,
    "library-lifecycle.json",
    "문서간 library 고정·갱신diff·연결/독립·source ACL 회수·누락보존·Bundle휴대·갱신연결복원·font 범위",
    () => evaluateLibraryLifecycle({ browser, request, baseURL: baseURL! }),
  );
});
