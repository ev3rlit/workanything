/** WorkAnything's finite GLSL authoring contract; native WebGL compiles the language. */
export const MATERIAL_LIMITS = Object.freeze({
  maxPixels: 1024 * 1024,
  maxDimension: 1024,
  maxSource: 8192,
  maxPrograms: 16,
  maxQueue: 32,
  deadlineMs: 3000,
  fps: 8,
  maxActive: 8,
  maxRasterPaints: 8,
  maxExportPaints: 64,
});
export function validateShader(source: string, names: string[] = []): void {
  const plain = source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ");
  if (
    source.length > MATERIAL_LIMITS.maxSource ||
    plain.split(/\s+/).length > 2048 ||
    (plain.match(/;/g)?.length ?? 0) > 128
  )
    throw new Error("Shader는 8 KiB·128문장 이내여야 합니다.");
  if (
    /#|\\|\[|\]|\b(for|while|do|switch|uniform|layout|buffer|shared|atomic\w*|discard)\b/.test(
      plain,
    )
  )
    throw new Error("반복문·배열·전처리·외부 리소스 선언은 허용하지 않습니다.");
  const functions = [
    ...plain.matchAll(
      /\b(?:void|float|vec[234]|mat[234]|int|bool)\s+(\w+)\s*\([^)]*\)\s*\{/g,
    ),
  ];
  if (
    functions.length !== 1 ||
    functions[0][1] !== "mainImage" ||
    !/void\s+mainImage\s*\(\s*out\s+vec4\s+\w+\s*,\s*(?:in\s+)?vec2\s+\w+\s*\)/.test(
      plain,
    )
  )
    throw new Error(
      "void mainImage(out vec4 color, in vec2 coord) 함수 하나를 작성하세요.",
    );
  if (
    names.length > 16 ||
    new Set(names).size !== names.length ||
    names.some(
      (name) =>
        !/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(name) ||
        /^(u_|gl_|mainImage$)/.test(name),
    )
  )
    throw new Error(
      "입력은 예약 접두사 u_/gl_를 제외한 고유 이름 최대 16개입니다.",
    );
}
export function materialDimensions(width: number, height: number) {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    throw new Error("효과의 크기가 올바르지 않습니다.");
  const scale = Math.min(
    1,
    MATERIAL_LIMITS.maxDimension / width,
    MATERIAL_LIMITS.maxDimension / height,
    Math.sqrt(MATERIAL_LIMITS.maxPixels / (width * height)),
  );
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}
export function shaderInputs(source: string) {
  const plain = source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ");
  return {
    time: /\bu_time\b/.test(plain),
    pointer: /\bu_pointer\b/.test(plain),
  };
}
export const DEFAULT_SHADER = `void mainImage(out vec4 color, in vec2 coord) {
  vec2 uv = coord / u_resolution;
  float wave = 0.5 + 0.5 * sin(uv.x * 9.0 + u_time);
  float mouse = 1.0 - clamp(distance(coord, u_pointer) / u_resolution.x, 0.0, 1.0);
  color = vec4(uv.x, wave * 0.65 + mouse * 0.2, 0.8, 1.0);
}`;
export const CONTENT_SHADER = `void mainImage(out vec4 color, in vec2 coord) {
  vec2 uv = coord / u_resolution;
  vec4 original = texture(u_content, uv);
  float wave = 0.85 + 0.15 * sin(uv.x * 12.0 + u_time);
  color = vec4(original.rgb * vec3(wave, 1.0, 0.9), original.a);
}`;
