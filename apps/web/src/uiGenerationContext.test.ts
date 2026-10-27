import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createUiScreen, readScreen, screenData } from "./progressiveUi";
import type { CanvasObject } from "./document";
import { UI_STREAM_PROMPT, UI_FINAL_PROMPT } from "./progressiveStream";
import {
  buildUiGenerationRequest,
  serializeUiGenerationPrompt,
  uiGenerationScreenHash,
  uiGenerationSourceScreen,
  UI_GENERATION_PROMPT_LIMIT,
  UiGenerationPromptTooLargeError,
  validateUiGenerationRequestSnapshot,
  type BuildUiGenerationRequestInput,
  type UiGenerationRequestV1,
} from "./uiGenerationContext";
import { uiRequestContextProblems } from "./uiDraftApplication";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const sha = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
function fixture(): BuildUiGenerationRequestInput {
  const object = createUiScreen("screen");
  const screen = readScreen(object)!;
  screen.design = { colors: { primary: "#174b3a" }, fontFamily: "sans" };
  screen.images = {
    selected: { src: `data:image/png;base64,${png}`, alt: "선택한 수업 사진" },
    excluded: {
      src: `data:image/png;base64,${png}`,
      alt: "전송하지 않을 사진",
    },
  };
  screen.interactions.go = {
    id: "go",
    elementId: "button",
    event: "press",
    action: { type: "back" },
  };
  object.data = screenData(screen);
  const markdown = (id: string, title: string, text: string): CanvasObject => ({
    ...createUiScreen(id),
    kind: "markdown",
    title,
    text,
    data: {
      localPath: "/Users/private/design.md",
      secret: "SOURCE-DATA-SECRET",
    },
  });
  return {
    requestId: "request-1",
    createdAt: "2026-10-25T05:00:00.000Z",
    target: { canvasId: "canvas", objectId: "screen", scope: "screen" },
    revision: "revision-1",
    objects: [
      object,
      markdown(
        "rules",
        "디자인 규칙",
        "# 문화센터\r\n주요 색은 진한 녹색, 문구는 존댓말.\r\n",
      ),
      markdown(
        "reference",
        "예약 과제",
        "클래스를 비교하고 예약할 수 있어야 합니다.",
      ),
      markdown("excluded", "제외 문서", "EXCLUDED-DOCUMENT-SECRET"),
      markdown("unrelated", "관계없는 문서", "UNRELATED-DOCUMENT-SECRET"),
    ],
    brief: {
      prompt: "문화센터 클래스 목록을 만들고 예약 동작을 구분해 주세요.",
      audience: "동네 주민",
      task: "수업 비교 후 예약",
      platform: "모바일 웹",
      mood: "차분하고 명확하게",
      screensAndStates: "목록·상세·완료·빈 목록·입력 오류",
      assumptions: ["실제 결제 없이 예약 시연만 합니다."],
    },
    ruleObjectIds: ["rules"],
    references: [
      { id: "reference-1", kind: "markdown", objectId: "reference" },
      { id: "image-1", kind: "image", imageId: "selected" },
      {
        id: "excluded-1",
        kind: "markdown",
        objectId: "excluded",
        included: false,
      },
    ],
    connection: {
      source: "model",
      profileId: "my-cli",
      label: "내 CLI",
      model: "actual-model",
      capability: "patch-stream",
    },
  };
}
const mutable = (value: ReturnType<typeof buildUiGenerationRequest>) =>
  structuredClone(value) as UiGenerationRequestV1;

describe("explicit generation context snapshot and actual outgoing prompt", () => {
  it("keeps canonical A for adoption but selects elements/images and sends only draft D plus explicit materials", () => {
    const input = fixture(),
      parent = buildUiGenerationRequest(input);
    const draft = uiGenerationSourceScreen(parent);
    draft.ui.elements.title.props.text = "수동으로 다듬은 문화센터";
    draft.ui.elements.draftOnly = {
      type: "Text",
      props: { text: "초안 전용 문구" },
      children: [],
    };
    draft.ui.elements.layout.children.push("draftOnly");
    draft.images = {
      draftImage: {
        src: `data:image/png;base64,${png}`,
        alt: "초안에서 선택한 사진",
      },
    };
    const inheritedText = "PRIVATE-INHERITED-RULE";
    input.draftSource = {
      runId: "parent-run",
      screen: draft,
      base: parent.base,
      applyAsCopy: true,
      designContext: {
        format: "workanything.ui-design-context.v1",
        rules: {
          inherited: {
            sourceRevision: null,
            text: inheritedText,
            sha256: sha(inheritedText),
          },
        },
      },
      designRuleAssets: {
        format: "workanything.ui-design-rule-assets.v1",
        aliases: {
          "/api/assets/private-rule-image": "/api/assets/private-current-image",
        },
      },
    };
    input.requestId = "refined";
    input.target = {
      ...input.target,
      scope: "text",
      elementIds: ["draftOnly"],
    };
    input.references = [
      { id: "draft-image", kind: "image", imageId: "draftImage" },
    ];
    input.ruleObjectIds = [];
    const request = buildUiGenerationRequest(input),
      serialized = serializeUiGenerationPrompt(request);
    expect(request.base).toEqual(parent.base);
    expect(request.source?.screen.ui.elements.title.props.text).toBe(
      "수동으로 다듬은 문화센터",
    );
    expect(serialized.payload.screen.ui.elements.title.props.text).toBe(
      "수동으로 다듬은 문화센터",
    );
    expect(serialized.payload.screenSha256).toBe(uiGenerationScreenHash(draft));
    expect(serialized.payload.source).toEqual({
      kind: "draft",
      runId: "parent-run",
      screenSha256: uiGenerationScreenHash(draft),
      applyAsCopy: true,
    });
    expect(serialized.payload.scopeInstructions.editableElementIds).toEqual([
      "draftOnly",
    ]);
    expect(serialized.payload.imageAssets[0].imageId).toBe("draftImage");
    expect(serialized.prompt).not.toContain(inheritedText);
    expect(serialized.prompt).not.toContain("private-rule-image");
    expect(serialized.prompt).not.toContain("private-current-image");
    expect(serialized.prompt).not.toContain(png);
    expect(serialized.payload).not.toHaveProperty("base");
    expect(validateUiGenerationRequestSnapshot(request)).toEqual(request);
    const detached = uiGenerationSourceScreen(request);
    detached.ui.elements.title.props.text = "다른 입력";
    expect(request.source?.screen.ui.elements.title.props.text).toBe(
      "수동으로 다듬은 문화센터",
    );
    expect(
      uiRequestContextProblems(request, input.objects, "canvas", "screen", {
        compareScreen: false,
      }),
    ).toEqual([]);
  });
  it("rejects changed draft provenance hashes, identity/catalog mismatches and false copy markers", () => {
    const input = fixture(),
      parent = buildUiGenerationRequest(input);
    input.draftSource = {
      runId: "draft-run",
      screen: parent.base.screen,
      base: parent.base,
    };
    const request = mutable(buildUiGenerationRequest(input));
    request.source!.screenSha256 = "0".repeat(64);
    expect(() => validateUiGenerationRequestSnapshot(request)).toThrow("hash");
    request.source!.screenSha256 = uiGenerationScreenHash(
      request.source!.screen,
    );
    (request.source as any).applyAsCopy = false;
    expect(() => validateUiGenerationRequestSnapshot(request)).toThrow(
      "출처·형식",
    );
    input.draftSource = {
      ...input.draftSource,
      screen: { ...parent.base.screen, screenId: "other" },
    };
    expect(() => buildUiGenerationRequest(input)).toThrow("화면·카탈로그");
    input.draftSource = {
      runId: "draft-run",
      screen: parent.base.screen,
      base: { ...parent.base, screenSha256: "0".repeat(64) },
    };
    expect(() => buildUiGenerationRequest(input)).toThrow("적용 기준");
  });
  it("builds the documented v1 request with exact rule bytes/hash/revision and optional brief fields", () => {
    const input = fixture();
    const snapshot = buildUiGenerationRequest(input);
    expect(snapshot.format).toBe("workanything.ui-generation-request.v1");
    expect(snapshot.target).toEqual({
      canvasId: "canvas",
      objectId: "screen",
      screenId: "screen",
      scope: "screen",
      elementIds: [],
    });
    expect(snapshot.resultCount).toBe(1);
    const rule = snapshot.proposedDesignContext!.rules.rules;
    expect(rule).toEqual({
      text: input.objects[1].text,
      sha256: sha(input.objects[1].text),
      sourceRevision: "revision-1",
    });
    expect(rule.text).toContain("\r\n");
    expect(snapshot.brief).toEqual(input.brief);
    const serialized = serializeUiGenerationPrompt(snapshot);
    expect(serialized.prompt.startsWith(UI_STREAM_PROMPT)).toBe(true);
    expect(serialized.bytes).toBe(Buffer.byteLength(serialized.prompt, "utf8"));
    expect(serialized.payload.resultsPerCall).toBe(1);
    expect(serialized.payload.transport).toMatchObject({
      output: "patch-jsonl",
      patchRoots: [
        "/root",
        "/elements",
        "/theme",
        "/design",
        "/viewport",
        "/images",
      ],
      screenMetadataOutput: true,
      imagePixelsSent: false,
      scopeEnforcement: false,
      sharedDocumentWrites: false,
    });
    expect(serialized.payload.scopeInstructions.allowedScreenFields).toEqual([
      "ui",
      "design",
      "viewport",
      "theme",
      "images",
    ]);
    expect(serialized.payload.scopeInstructions.advisoryOnly).toBe(false);
    expect(serialized.payload.scopeInstructions.applyOperation).toBe("uiApply");
    expect(serialized.plannedCalls).toBe(1);
    expect(
      serialized.payload.scopeInstructions.requiresScopeValidationBeforeApply,
    ).toBe(true);
    expect(serialized.payload.screen.interactions).toEqual(
      snapshot.base.screen.interactions,
    );
  });

  it("copies only public profile fields and never reads unrelated document contents", () => {
    const input = fixture();
    const privateProfile = {
      ...input.connection,
      endpoint: "https://secret.invalid/api",
      apiKey: "PROFILE-API-SECRET",
      keyEnv: "PRIVATE_ENV_NAME",
      command: "/Users/private/model-cli",
      checkout: "/Users/private/repository",
    };
    Object.defineProperty(privateProfile, "env", {
      get() {
        throw Error("Unselected profile data was read");
      },
    });
    input.connection = privateProfile;
    Object.defineProperty(input.objects[4], "text", {
      get() {
        throw Error("Unrelated document text was read");
      },
    });
    Object.defineProperty(input.objects[4], "data", {
      get() {
        throw Error("Unrelated document data was read");
      },
    });
    const snapshot = buildUiGenerationRequest(input);
    const serialized = serializeUiGenerationPrompt(snapshot);
    expect(snapshot.connection).toEqual({
      source: "model",
      profileId: "my-cli",
      label: "내 CLI",
      model: "actual-model",
      capability: "patch-stream",
    });
    for (const secret of [
      "PROFILE-API-SECRET",
      "PRIVATE_ENV_NAME",
      "secret.invalid",
      "/Users/private",
      "SOURCE-DATA-SECRET",
      "UNRELATED-DOCUMENT-SECRET",
    ])
      expect(JSON.stringify(snapshot) + serialized.prompt).not.toContain(
        secret,
      );
  });

  it("preserves historical attachment aliases for private recovery without sending them to the model", () => {
    const input = fixture();
    const assets = {
      format: "workanything.ui-design-rule-assets.v1",
      aliases: {
        "/api/assets/original-image":
          "personal-asset:00000000-0000-4000-8000-000000000012",
      },
    };
    input.objects[0].data.designRuleAssets = assets;
    const request = buildUiGenerationRequest(input);
    expect(request.base.designRuleAssets).toEqual(assets);
    expect(
      validateUiGenerationRequestSnapshot(request).base.designRuleAssets,
    ).toEqual(assets);
    expect(serializeUiGenerationPrompt(request).prompt).not.toContain(
      "00000000-0000-4000-8000-000000000012",
    );
    expect(serializeUiGenerationPrompt(request).prompt).not.toContain(
      "designRuleAssets",
    );
  });

  it("retains excluded references locally but sends neither their content nor any image pixels", () => {
    const snapshot = buildUiGenerationRequest(fixture());
    const serialized = serializeUiGenerationPrompt(snapshot);
    expect(snapshot.references["excluded-1"].text).toBe(
      "EXCLUDED-DOCUMENT-SECRET",
    );
    expect(serialized.excludedReferenceIds).toEqual(["excluded-1"]);
    expect(Object.keys(serialized.payload.references)).toEqual([
      "reference-1",
      "image-1",
    ]);
    expect(serialized.prompt).not.toContain("EXCLUDED-DOCUMENT-SECRET");
    expect(serialized.prompt).not.toContain("data:image/");
    expect(serialized.prompt).not.toContain(png);
    expect(serialized.payload.screen).not.toHaveProperty("images");
    expect(serialized.payload.imageAssets).toEqual([
      {
        imageId: "selected",
        alt: "선택한 수업 사진",
        sha256: sha(Buffer.from(png, "base64")),
        pixelsSent: false,
      },
    ]);
    expect(serialized.prompt).not.toContain("전송하지 않을 사진");
    expect(serialized.notices.join()).toContain(
      "이미지 픽셀은 전송하지 않습니다",
    );
    expect(snapshot.base.screen.images!.excluded.src).toContain(png);
  });

  it("deep-clones and freezes the selected snapshot without freezing the source document", () => {
    const input = fixture();
    const snapshot = buildUiGenerationRequest(input);
    const originalText = snapshot.base.screen.ui.elements.title.props.text;
    const source = input.objects[0].data.progressiveUi as Record<string, any>;
    source.ui.elements.title.props.text = "새 원본 제목";
    input.objects[1].text = "변경한 규칙";
    input.brief.prompt = "변경한 요청";
    expect(snapshot.base.screen.ui.elements.title.props.text).toBe(
      originalText,
    );
    expect(snapshot.proposedDesignContext!.rules.rules.text).toContain(
      "# 문화센터",
    );
    expect(snapshot.brief.prompt).not.toBe(input.brief.prompt);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.base.screen.ui.elements.title.props)).toBe(
      true,
    );
    expect(Object.isFrozen(input.objects[0])).toBe(false);
    expect(() => {
      (
        snapshot.base.screen.ui.elements.title.props as Record<string, unknown>
      ).text = "금지";
    }).toThrow();
  });

  it("hashes equivalent object key orders identically while preserving array semantics", () => {
    const screen = readScreen(fixture().objects[0])!;
    const reordered = {
      ...screen,
      ui: {
        root: screen.ui.root,
        elements: Object.fromEntries(
          Object.entries(screen.ui.elements)
            .reverse()
            .map(([id, element]) => [
              id,
              {
                children: element.children,
                props: Object.fromEntries(
                  Object.entries(element.props).reverse(),
                ),
                type: element.type,
              },
            ]),
        ),
      },
    };
    expect(uiGenerationScreenHash(reordered)).toBe(
      uiGenerationScreenHash(screen),
    );
    reordered.ui.elements.layout.children = [
      ...screen.ui.elements.layout.children,
    ].reverse();
    expect(uiGenerationScreenHash(reordered)).not.toBe(
      uiGenerationScreenHash(screen),
    );
  });

  it("measures the complete real prompt exactly at the UTF-8 transport boundary", () => {
    const input = fixture();
    input.ruleObjectIds = [];
    input.references = [];
    input.brief = { prompt: "x" };
    const measured = serializeUiGenerationPrompt(
      buildUiGenerationRequest(input),
    );
    const remaining = UI_GENERATION_PROMPT_LIMIT - measured.bytes;
    input.brief.prompt =
      "x" + "가".repeat(Math.floor(remaining / 3)) + "a".repeat(remaining % 3);
    const exact = serializeUiGenerationPrompt(buildUiGenerationRequest(input));
    expect(exact.bytes).toBe(20_000);
    expect(exact.prompt.length).toBeLessThan(20_000);
    input.brief.prompt += "가";
    const snapshot = buildUiGenerationRequest(input);
    expect(() => serializeUiGenerationPrompt(snapshot)).toThrow(
      UiGenerationPromptTooLargeError,
    );
    try {
      serializeUiGenerationPrompt(snapshot);
    } catch (error) {
      expect(error).toMatchObject({ bytes: 20_003, limit: 20_000 });
    }
    expect(snapshot.brief.prompt).toBe(input.brief.prompt);
  });

  it("expresses partial scope and preserved IDs without claiming to enforce or apply it", () => {
    const input = fixture();
    input.target.scope = "text";
    input.target.elementIds = ["title"];
    input.references = [];
    input.ruleObjectIds = [];
    const snapshot = buildUiGenerationRequest(input);
    const serialized = serializeUiGenerationPrompt(snapshot);
    expect(serialized.payload.scopeInstructions).toMatchObject({
      editableElementIds: ["title"],
      preservedElementIds: ["layout", "description", "button"],
      allowedElementFields: ["props/text"],
      allowNewElementIds: false,
      interactions: "preserve",
      requiresScopeValidationBeforeApply: true,
    });
    expect(input.objects[0].data).toEqual(
      screenData(snapshot.base.screen as any),
    );
    input.target.scope = "elements";
    input.target.elementIds = ["layout"];
    expect(
      serializeUiGenerationPrompt(buildUiGenerationRequest(input)).payload
        .scopeInstructions.editableElementIds,
    ).toEqual(["layout", "title", "description", "button"]);
    input.target.scope = "layout";
    input.target.elementIds = ["layout"];
    const layout = serializeUiGenerationPrompt(buildUiGenerationRequest(input))
      .payload.scopeInstructions.allowedElementFields;
    expect(layout).toContain("props/direction");
    expect(layout).toContain("props/style/gap");
    expect(layout).not.toContain("props/style/color");
    input.target.scope = "style";
    const style = serializeUiGenerationPrompt(buildUiGenerationRequest(input))
      .payload.scopeInstructions.allowedElementFields;
    expect(style).toContain("props/style/color");
    expect(style).not.toContain("props/style/width");
  });

  it("keeps supported legacy catalogs unchanged and refuses unsupported catalogs", () => {
    const input = fixture();
    const screen = readScreen(input.objects[0])!;
    screen.catalog.version = "1.0.0";
    delete screen.design;
    delete screen.viewport;
    delete screen.images;
    input.objects[0].data = screenData(screen);
    input.references = [];
    input.ruleObjectIds = [];
    const snapshot = buildUiGenerationRequest(input);
    expect(snapshot.base.screen.catalog.version).toBe("1.0.0");
    expect(
      serializeUiGenerationPrompt(snapshot).payload.scopeInstructions
        .allowedScreenFields,
    ).toEqual(["ui"]);
    input.target.scope = "style";
    expect(() => buildUiGenerationRequest(input)).toThrow("1.1.0");
    const alteredLegacy = mutable(snapshot);
    alteredLegacy.target.scope = "style";
    expect(() => serializeUiGenerationPrompt(alteredLegacy)).toThrow("1.1.0");
    input.target.scope = "screen";
    screen.catalog.version = "unknown-recovery";
    input.objects[0].data = screenData(screen);
    expect(() => buildUiGenerationRequest(input)).toThrow(
      "지원하지 않는 카탈로그",
    );
  });

  it("rejects deleted/non-Markdown references and ambiguous include/exclude selections", () => {
    const input = fixture();
    input.ruleObjectIds = ["missing"];
    expect(() => buildUiGenerationRequest(input)).toThrow("디자인 규칙이 삭제");
    input.ruleObjectIds = ["screen"];
    expect(() => buildUiGenerationRequest(input)).toThrow("기존 Markdown");
    input.ruleObjectIds = [];
    input.references = [{ id: "r", kind: "markdown", objectId: "missing" }];
    expect(() => buildUiGenerationRequest(input)).toThrow("참조 문서가 삭제");
    input.references = [{ id: "r", kind: "markdown", objectId: "screen" }];
    expect(() => buildUiGenerationRequest(input)).toThrow("Markdown만 지원");
    input.references = [{ id: "i", kind: "image", imageId: "missing" }];
    expect(() => buildUiGenerationRequest(input)).toThrow("참조 이미지가 삭제");
    const malformed = fixture();
    const imageScreen = readScreen(malformed.objects[0])!;
    imageScreen.images!.selected.src = `data:image/png;base64,${png.slice(0, 13)}`;
    malformed.objects[0].data = screenData(imageScreen);
    expect(() => buildUiGenerationRequest(malformed)).toThrow("base64 원문");
    input.ruleObjectIds = ["rules"];
    input.references = [
      { id: "r", kind: "markdown", objectId: "rules", included: false },
    ];
    expect(() => buildUiGenerationRequest(input)).toThrow(
      "규칙에 포함하면서 참조에서 제외",
    );
  });

  it("enforces the documented UTF-8 rule budgets and detects tampered saved snapshots", () => {
    const input = fixture();
    input.objects[1].text = "가".repeat(21_846);
    expect(() => buildUiGenerationRequest(input)).toThrow("65536바이트");
    const valid = fixture();
    const snapshot = buildUiGenerationRequest(valid);
    const changedScreen = mutable(snapshot);
    changedScreen.base.screen.ui.elements.title.props.text = "몰래 바꾼 원본";
    expect(() => serializeUiGenerationPrompt(changedScreen)).toThrow(
      "snapshot의 내용 또는 hash",
    );
    const changedRule = mutable(snapshot);
    changedRule.proposedDesignContext!.rules.rules.text += "변경";
    expect(() => serializeUiGenerationPrompt(changedRule)).toThrow("SHA-256");
    const changedReference = mutable(snapshot);
    changedReference.references["reference-1"].text += "변경";
    expect(() => serializeUiGenerationPrompt(changedReference)).toThrow(
      "참조 문서의 hash",
    );
  });

  it("keeps adopted canonical rules distinct from selected next versions and never sends history automatically", () => {
    const input = fixture();
    const oldText = "ADOPTED-HISTORY-ONLY: 이미 채택한 과거 디자인 규칙";
    const adopted = {
      format: "workanything.ui-design-context.v1",
      rules: {
        "deleted-old-rule": {
          sourceRevision: "older-revision",
          text: oldText,
          sha256: sha(oldText),
        },
      },
    };
    input.objects[0].data.designContext = adopted;
    const snapshot = buildUiGenerationRequest(input);
    expect(snapshot.base.designContext).toEqual(adopted);
    expect(snapshot.proposedDesignContext!.rules.rules.sourceRevision).toBe(
      "revision-1",
    );
    expect(snapshot.proposedDesignContext!.rules.rules.text).not.toBe(oldText);
    expect(serializeUiGenerationPrompt(snapshot).prompt).not.toContain(oldText);
    expect(input.objects[0].data.designContext).toEqual(adopted);
    input.ruleObjectIds = [];
    const empty = buildUiGenerationRequest(input);
    expect(empty.proposedDesignContext!.rules).toEqual({});
    expect(empty.base.designContext).toEqual(adopted);
    input.ruleObjectIds = undefined;
    const unchanged = buildUiGenerationRequest(input);
    expect(unchanged).not.toHaveProperty("proposedDesignContext");
    expect(unchanged.base.designContext).toEqual(adopted);
    expect(serializeUiGenerationPrompt(unchanged).payload.rules).toEqual({});
    expect(serializeUiGenerationPrompt(unchanged).prompt).not.toContain(
      oldText,
    );
    expect(Object.isFrozen(adopted)).toBe(false);
  });

  it("enforces rule count and total bytes without silently dropping selected versions", () => {
    const input = fixture();
    const rules = Array.from({ length: 9 }, (_, index) => ({
      ...input.objects[1],
      id: `rule-${index}`,
      text: "a".repeat(65_536),
    }));
    input.objects = [input.objects[0], ...rules];
    input.references = [];
    input.ruleObjectIds = rules.map((rule) => rule.id);
    expect(() => buildUiGenerationRequest(input)).toThrow("최대 8개");
    input.ruleObjectIds = rules.slice(0, 5).map((rule) => rule.id);
    expect(() => buildUiGenerationRequest(input)).toThrow("262144바이트");
    expect(rules.every((rule) => rule.text.length === 65_536)).toBe(true);
  });

  it("re-whitelists saved request metadata instead of trusting extra fields", () => {
    const snapshot = mutable(buildUiGenerationRequest(fixture()));
    (snapshot.connection as any).endpoint = "SAVED-PROFILE-SECRET";
    (snapshot.target as any).checkout = "/Users/private/checkout";
    (snapshot.references["reference-1"] as any).key = "SAVED-REFERENCE-SECRET";
    const outgoing = serializeUiGenerationPrompt(snapshot);
    for (const value of [
      "SAVED-PROFILE-SECRET",
      "/Users/private/checkout",
      "SAVED-REFERENCE-SECRET",
    ])
      expect(outgoing.prompt).not.toContain(value);
    (snapshot.proposedDesignContext!.rules.rules as any).endpoint =
      "SAVED-RULE-SECRET";
    expect(() => serializeUiGenerationPrompt(snapshot)).toThrow("필드");
  });

  it("requires explicit valid targets/connections and never expands result count by itself", () => {
    const input = fixture();
    input.target.elementIds = ["missing"];
    expect(() => buildUiGenerationRequest(input)).toThrow("선택 요소가 삭제");
    input.target.elementIds = [];
    input.target.scope = "elements";
    expect(() => buildUiGenerationRequest(input)).toThrow("요소를 먼저 선택");
    input.target.scope = "screen";
    input.target.objectId = "missing";
    expect(() => buildUiGenerationRequest(input)).toThrow("대상 화면이 삭제");
    input.target.objectId = "screen";
    input.connection.profileId = undefined;
    expect(() => buildUiGenerationRequest(input)).toThrow("프로필이 필요");
    input.connection = { source: "file", capability: "final-only" };
    input.revision = null;
    input.resultCount = 3;
    const result = serializeUiGenerationPrompt(buildUiGenerationRequest(input));
    expect(result.plannedCalls).toBe(3);
    expect(result.payload.resultsPerCall).toBe(1);
    expect(result.payload.baseRevision).toBeNull();
    expect(result.payload.transport.output).toBe("ui-spec-json");
    expect(result.payload.transport.patchRoots).toEqual([]);
    expect(result.prompt).toContain("완성본 전용입니다.");
    expect(result.prompt.startsWith(UI_FINAL_PROMPT)).toBe(true);
    expect(result.prompt).not.toContain("JSONL 패치 출력 지시 대신");
    input.resultCount = 0;
    expect(() => buildUiGenerationRequest(input)).toThrow("1 이상의 정수");
  });
  it("validates private recovery without the outbound limit and validates excluded materials too", () => {
    const input = fixture();
    input.brief.prompt = "가".repeat(10_000);
    const original = buildUiGenerationRequest(input);
    const recovered = validateUiGenerationRequestSnapshot(
      structuredClone(original),
    );
    expect(recovered).toEqual(original);
    expect(Object.isFrozen(recovered.base.screen)).toBe(true);
    expect(() => serializeUiGenerationPrompt(recovered)).toThrow(
      UiGenerationPromptTooLargeError,
    );
    const changed = mutable(original);
    changed.references["excluded-1"].sha256 = "wrong";
    expect(() => validateUiGenerationRequestSnapshot(changed)).toThrow(
      "참조 문서의 hash",
    );
    const badTime = mutable(original);
    badTime.createdAt = "invalid";
    expect(() => validateUiGenerationRequestSnapshot(badTime)).toThrow(
      "생성 시각",
    );
    const badCount = mutable(original);
    badCount.resultCount = 0;
    expect(() => validateUiGenerationRequestSnapshot(badCount)).toThrow(
      "결과 개수",
    );
  });
  it("retains only the public profile transport enum", () => {
    const input = fixture();
    input.connection.transport = "local-http";
    input.connection.profileVersion = "9".repeat(64);
    const snapshot = buildUiGenerationRequest(input);
    expect(snapshot.connection.transport).toBe("local-http");
    expect(snapshot.connection.profileVersion).toBe("9".repeat(64));
    expect(
      serializeUiGenerationPrompt(snapshot).payload.connection.transport,
    ).toBe("local-http");
    input.connection.transport = "https://private.invalid" as any;
    expect(() => buildUiGenerationRequest(input)).toThrow("프로필 전송 방식");
    input.connection.transport = "stdio";
    input.connection.profileVersion = "INVALID";
    expect(() => buildUiGenerationRequest(input)).toThrow("프로필 버전");
  });
});
