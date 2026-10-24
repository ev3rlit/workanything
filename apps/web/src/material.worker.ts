/// <reference lib="webworker" />
import { meshTriangles, type RGBA } from "./paint";
import { angularShaderBody } from "./angularShader";
import type { Paint } from "./design";
import { materialDimensions, validateShader } from "./shaderPolicy";
export type MaterialInput = {
  paint: Paint;
  width: number;
  height: number;
  colors: Record<string, RGBA>;
  source?: string;
  uniforms?: Record<string, number | boolean | RGBA>;
  time?: number;
  pointer?: [number, number];
  content?: ImageBitmap;
};
const surface = new OffscreenCanvas(1, 1);
let context: WebGL2RenderingContext | null = null;
const programs = new Map<string, WebGLProgram>();
const failedPrograms = new Map<string, string>();
const vertex = `#version 300 es
in vec2 a_position; in vec4 a_color; out vec4 v_color;
void main(){ gl_Position=vec4(a_position.x*2.0-1.0,1.0-a_position.y*2.0,0.0,1.0); v_color=a_color; }`;
function compile(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const error = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`GLSL: ${error?.slice(0, 1000)}`);
  }
  return shader;
}
function program(gl: WebGL2RenderingContext, source: string) {
  if (failedPrograms.has(source)) throw new Error(failedPrograms.get(source)!);
  const cached = programs.get(source);
  if (cached) {
    programs.delete(source);
    programs.set(source, cached);
    return cached;
  }
  let v: WebGLShader | undefined, f: WebGLShader | undefined;
  const p = gl.createProgram()!;
  try {
    v = compile(gl, gl.VERTEX_SHADER, vertex);
    f = compile(gl, gl.FRAGMENT_SHADER, source);
    gl.attachShader(p, v);
    gl.attachShader(p, f);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(`GLSL link: ${gl.getProgramInfoLog(p)}`);
  } catch (error) {
    failedPrograms.set(
      source,
      error instanceof Error ? error.message : String(error),
    );
    gl.deleteProgram(p);
    throw error;
  } finally {
    if (v) gl.deleteShader(v);
    if (f) gl.deleteShader(f);
  }
  programs.set(source, p);
  return p;
}
async function render(input: MaterialInput): Promise<ImageBitmap> {
  const size = materialDimensions(input.width, input.height);
  const gl = (context ??= surface.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    antialias: false,
    depth: false,
    stencil: false,
  }));
  if (!gl || gl.isContextLost())
    throw new Error(
      "WebGL2를 사용할 수 없습니다. 저장된 정적 캡처를 사용하세요.",
    );
  const textureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  const viewportSize = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
  if (
    size.width > Math.min(textureSize, viewportSize[0]) ||
    size.height > Math.min(textureSize, viewportSize[1])
  )
    throw new Error(
      `현재 GPU가 ${size.width}×${size.height} 렌더 크기를 지원하지 않습니다.`,
    );
  if (surface.width !== size.width) surface.width = size.width;
  if (surface.height !== size.height) surface.height = size.height;
  gl.viewport(0, 0, size.width, size.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.disable(gl.BLEND);
  let fragment: string, data: Float32Array;
  if (input.paint.type === "mesh") {
    if (!input.paint.mesh) throw new Error("메시 데이터가 없습니다.");
    data = meshTriangles(input.paint.mesh, input.colors);
    fragment = `#version 300 es\nprecision highp float; in vec4 v_color; out vec4 result; void main(){result=v_color;}`;
  } else {
    data = new Float32Array([
      0, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 1,
      1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1,
    ]);
    let body = input.source ?? "";
    const uniforms = input.uniforms ?? {};
    if (input.paint.type === "angular") {
      body = angularShaderBody(input.paint, input.colors);
    } else validateShader(body, Object.keys(uniforms));
    fragment = `#version 300 es\nprecision highp float; in vec4 v_color; out vec4 result; uniform vec2 u_resolution; uniform vec2 u_pointer; uniform float u_time; uniform sampler2D u_content;\n${Object.entries(
      uniforms,
    )
      .map(
        ([name, value]) =>
          `uniform ${Array.isArray(value) ? "vec4" : typeof value === "boolean" ? "bool" : "float"} ${name};`,
      )
      .join(
        "\n",
      )}\n${body}\nvoid main(){mainImage(result,vec2(gl_FragCoord.x,u_resolution.y-gl_FragCoord.y)); result=clamp(result,0.0,1.0);}`;
  }
  const p = program(gl, fragment),
    buffer = gl.createBuffer()!,
    texture = gl.createTexture()!;
  try {
    gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
    const position = gl.getAttribLocation(p, "a_position"),
      color = gl.getAttribLocation(p, "a_color");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 24, 0);
    if (color >= 0) {
      gl.enableVertexAttribArray(color);
      gl.vertexAttribPointer(color, 4, gl.FLOAT, false, 24, 8);
    }
    gl.uniform2f(
      gl.getUniformLocation(p, "u_resolution"),
      size.width,
      size.height,
    );
    gl.uniform1f(gl.getUniformLocation(p, "u_time"), input.time ?? 0);
    gl.uniform2f(
      gl.getUniformLocation(p, "u_pointer"),
      (input.pointer?.[0] ?? 0.5) * size.width,
      (input.pointer?.[1] ?? 0.5) * size.height,
    );
    for (const [name, value] of Object.entries(input.uniforms ?? {})) {
      const location = gl.getUniformLocation(p, name);
      if (Array.isArray(value)) gl.uniform4fv(location, value);
      else if (typeof value === "boolean")
        gl.uniform1i(location, Number(value));
      else gl.uniform1f(location, Number(value));
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (input.content) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        input.content,
      );
    } else
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([0, 0, 0, 0]),
      );
    gl.uniform1i(gl.getUniformLocation(p, "u_content"), 0);
    gl.drawArrays(gl.TRIANGLES, 0, data.length / 6);
    if (gl.getError() !== gl.NO_ERROR)
      throw new Error("GPU가 효과를 렌더링하지 못했습니다.");
    return surface.transferToImageBitmap();
  } finally {
    gl.deleteBuffer(buffer);
    gl.deleteTexture(texture);
    input.content?.close();
  }
}
self.onmessage = async (
  event: MessageEvent<{ id: number; input: MaterialInput }>,
) => {
  try {
    const bitmap = await render(event.data.input);
    self.postMessage({ id: event.data.id, bitmap }, [bitmap]);
  } catch (error) {
    self.postMessage({
      id: event.data.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

// Initialization is observable separately from rendering.
self.postMessage({ ready: true });
