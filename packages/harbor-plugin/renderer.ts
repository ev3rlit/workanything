import {
  BackSide,
  BoxGeometry,
  Camera,
  Color,
  Data3DTexture,
  RedFormat,
  DataTexture,
  DepthTexture,
  DoubleSide,
  HalfFloatType,
  LessEqualCompare,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { random, v } from "./geometry";
import { fireflies } from "./motes";
import { boat, coast, constrain, gulls, meadow, maple } from "./coast";
import { causeway, lighthouse, orbits, palace, sunDial } from "./observatory";
import {
  skyFragment,
  skyVertex,
  waterFragment,
  waterVertex,
} from "./atmosphere";
import { fragment, vertex } from "./surfaces";
import { extract, grade, quadVertex } from "./grade";
import type { Lighting } from "./light";

function noiseTexture() {
  const rnd = random(47);
  const texture = new DataTexture(
    Uint8Array.from({ length: 256 * 256 * 4 }, () => rnd() * 256),
    256,
    256,
  );
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function volumeTexture() {
  const rnd = random(137);
  const texture = new Data3DTexture(
    Uint8Array.from({ length: 64 ** 3 }, () => rnd() * 256),
    64,
    64,
    64,
  );
  texture.format = RedFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const fleet = [
  [-13, 23, -0.83, 1.12],
  [19, 26, 0.63, 0.94],
  [-26, 15, 0.96, 0.76],
  [24, 42, 1.83, 1.32],
  [-33, 36, 0.25, 0.72],
  [-6, 27, 1.21, 0.51],
];

function targets(width: number, hdr: boolean, samples: number) {
  const height = (width * 9) / 16;
  const options = { type: hdr ? HalfFloatType : UnsignedByteType };
  const image = new WebGLRenderTarget(width, height, {
    ...options,
    samples,
    depthTexture: new DepthTexture(width, height),
  });
  const reflection = new WebGLRenderTarget(width / 2, height / 2, options);
  const glow = new WebGLRenderTarget(
    Math.floor(width / 4),
    Math.floor(height / 4),
    {
      ...options,
      minFilter: LinearMipmapLinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
    },
  );
  return {
    image,
    reflection,
    glow,
    dispose() {
      image.dispose();
      reflection.dispose();
      glow.dispose();
    },
  };
}

// One WebGL context and one island serve all visible canvases in this tab.
// A reflection is view-dependent. The sun map is only invalidated by a
// change of direction, and is shared even while both cameras are moving.
export function createHarbor() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    powerPreference: "high-performance",
  });
  if (!gl) throw Error("WebGL 2");
  const renderer = new WebGLRenderer({ canvas, context: gl, alpha: false });
  renderer.info.autoReset = false;
  renderer.debug.onShaderError = (ctx, _program, vertex, fragment) => {
    throw Error(
      [ctx.getShaderInfoLog(vertex), ctx.getShaderInfoLog(fragment)].join("\n"),
    );
  };
  const hdr = !!gl.getExtension("EXT_color_buffer_float");
  const maxWidth = Math.min(
    gl.getParameter(gl.MAX_TEXTURE_SIZE),
    gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    gl.getParameter(gl.MAX_VIEWPORT_DIMS)[0],
  );
  const supported = (format: number): Int32Array =>
    gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES) ??
    new Int32Array();
  const counts = supported(hdr ? gl.RGBA16F : gl.RGBA8);
  const depthCounts = supported(gl.DEPTH_COMPONENT24);
  const samples = Math.max(
    0,
    ...Array.from(counts).filter((n) => n <= 4 && depthCounts.includes(n)),
  );
  const scene = new Scene();
  const camera = new PerspectiveCamera(50, 16 / 9, 0.12, 520);
  const mirror = camera.clone();
  const shadowEye = new OrthographicCamera(-52, 52, 52, -52, 1, 245);
  const shadow = new WebGLRenderTarget(2048, 2048, {
    depthTexture: new DepthTexture(2048, 2048),
  });
  const depth = shadow.depthTexture!;
  depth.compareFunction = LessEqualCompare;
  depth.magFilter = depth.minFilter = LinearFilter;
  const shadowMaterial = new MeshBasicMaterial({
    side: DoubleSide,
    colorWrite: false,
  });
  const noise = noiseTexture(),
    volume = volumeTexture();
  const u = {
    screenHeight: { value: 0 },
    clock: { value: 0 },
    dusk: { value: 0 },
    twilight: { value: 0 },
    night: { value: 0 },
    mist: { value: 0 },
    clouds: { value: 0 },
    wind: { value: 0 },
    windTime: { value: 0 },
    lights: { value: 0 },
    horizon: { value: new Color() },
    sun: { value: v() },
    moon: { value: v(-0.31, 0.255, -0.88).normalize() },
    key: { value: v() },
    keyColor: { value: new Color() },
    noiseMap: { value: noise },
    volume: { value: volume },
    sunMatrix: { value: new Matrix4() },
    sunlight: { value: depth },
    mirrorMatrix: { value: new Matrix4() },
    reflection: { value: shadow.texture },
    mirrored: { value: false },
    hulls: { value: fleet.map(() => new Vector4()) },
  };
  const surface = new ShaderMaterial({
    uniforms: u,
    vertexShader: vertex,
    fragmentShader: fragment,
    side: DoubleSide,
  });
  const palaceMesh = new Mesh(palace(), surface);
  const star = new Mesh(orbits(), surface);
  star.position.copy(sunDial);
  const flock = new Mesh(gulls(), surface);
  const meadowMesh = new Mesh(meadow(), surface);
  const sparks = fireflies(u);
  const vessel = boat();
  const boats = fleet.map(([x, z, yaw, scale]) => {
    const obj = new Mesh(vessel, surface);
    obj.position.set(x, 0, z);
    obj.scale.setScalar(scale);
    obj.rotation.y = yaw;
    return obj;
  });
  const { terrain, facades } = coast();
  const still = [
    palaceMesh,
    new Mesh(causeway(), surface),
    new Mesh(terrain, surface),
    new Mesh(lighthouse(), surface),
  ];
  const sky = new Mesh(
    new BoxGeometry(2, 2, 2),
    new ShaderMaterial({
      uniforms: u,
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      side: BackSide,
      depthWrite: false,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = 2;
  const water = new Mesh(
    new PlaneGeometry(840, 840),
    new ShaderMaterial({
      uniforms: u,
      defines: { BOATS: fleet.length },
      vertexShader: waterVertex,
      fragmentShader: waterFragment,
    }),
  );
  water.rotation.x = -Math.PI / 2;
  water.renderOrder = 1;
  scene.add(
    ...still,
    new Mesh(facades, surface),
    new Mesh(maple(), surface),
    star,
    flock,
    meadowMesh,
    ...boats,
    water,
    sky,
    sparks,
  );
  // Layers 1 and 2 exclude the water from its own reflection, and exclude
  // moving sails, feathers and grass blades from the cached shadow pass.
  for (const obj of still) obj.layers.enable(2);
  for (const obj of [...still, sky, star, ...boats]) obj.layers.enable(1);
  shadowEye.layers.set(2);
  mirror.layers.set(1);
  const quad = new PlaneGeometry(2, 2);
  const postCamera = new Camera();
  const pixel = new Vector2(),
    sunUV = new Vector2();
  const post = {
    pixel: { value: pixel },
    sunUV: { value: sunUV },
    night: u.night,
    shafts: { value: 0 },
    image: { value: shadow.texture },
    depthMap: { value: depth },
    glow: { value: shadow.texture },
    hdr: { value: hdr },
  };
  const fullscreen = (source: string) =>
    new Mesh(
      quad,
      new ShaderMaterial({
        uniforms: post,
        vertexShader: quadVertex,
        fragmentShader: source,
        depthTest: false,
        depthWrite: false,
      }),
    );
  const bloom = fullscreen(extract),
    finish = fullscreen(grade);
  const buffers = new Map<number, ReturnType<typeof targets>>();
  let lastDusk = -1;
  function lighting(settings: Lighting, time: number) {
    const { dusk, fog, lights, wind, clouds } = settings;
    const twilight =
      smooth(0.215, 0.545, dusk) * (1 - smooth(0.62, 0.93, dusk));
    const night = smooth(0.59, 0.985, dusk);
    u.clock.value = time;
    u.night.value = night;
    u.twilight.value = twilight;
    u.dusk.value = dusk;
    u.mist.value = fog;
    sparks.visible = dusk > 0.48;
    u.clouds.value = clouds;
    u.lights.value = lights;
    u.wind.value = wind;
    u.windTime.value = time * wind + (settings.windOffset ?? 0);
    u.horizon.value
      .setRGB(0.58, 0.89, 1.21)
      .lerp(new Color(1.58, 0.45, 0.18), twilight)
      .lerp(new Color(0.136, 0.036, 0.144), night);
    u.sun.value.set(-0.69 + dusk * 0.86, 0.55 - dusk * 0.8, -0.94).normalize();
    u.key.value.copy(u.sun.value).lerp(u.moon.value, night);
    u.key.value.y = Math.max(0.105, u.key.value.y);
    u.key.value.normalize();
    u.keyColor.value
      .setRGB(1.81, 1.57, 1.18)
      .lerp(new Color(2.15, 0.85, 0.29), twilight)
      .lerp(new Color(0.14, 0.265, 0.51), night)
      .multiplyScalar(1.12 - 0.34 * clouds);
    star.rotation.z = time * 0.14;
    star.rotation.y = Math.sin(time * 0.18) * 0.31;
    flock.position.set(
      -18 + Math.cos(time * 0.13) * 20,
      18 + Math.sin(time * 0.16) * 2,
      21 + Math.sin(time * 0.13) * 18,
    );
    flock.rotation.y = -time * 0.13;
    for (const [i, obj] of boats.entries()) {
      const [x, z, yaw] = fleet[i];
      obj.position.set(
        x + Math.sin(time * 0.21 + i) * wind * 1.6,
        Math.cos(time * 1.1 + i) * wind * 0.14,
        z + Math.sin(time * 0.17 + i) * wind * 1.45,
      );
      obj.rotation.set(
        0.035 * wind * Math.sin(time + i * 2),
        yaw + 0.16 * wind * Math.cos(time * 0.3 + i),
        wind * 0.118 * Math.cos(time * 1.27 + i * 3),
      );
      // Inverse rigid transforms keep the waterline attached as each boat turns.
      u.hulls.value[i].set(
        obj.position.x,
        obj.position.z,
        Math.cos(obj.rotation.y) / obj.scale.x,
        Math.sin(obj.rotation.y) / obj.scale.x,
      );
    }
    if (lastDusk !== dusk) {
      const center = v(0, 7, 30);
      shadowEye.position.copy(center).addScaledVector(u.key.value, 114);
      shadowEye.lookAt(center);
      shadowEye.updateMatrixWorld();
      u.sunMatrix.value.multiplyMatrices(
        shadowEye.projectionMatrix,
        shadowEye.matrixWorldInverse,
      );
      scene.overrideMaterial = shadowMaterial;
      renderer.setRenderTarget(shadow);
      renderer.render(scene, shadowEye);
      scene.overrideMaterial = null;
      lastDusk = dusk;
    }
  }
  function draw(frame: number[], settings: Lighting, width: number) {
    if (renderer.getContext().isContextLost())
      throw Error("WebGL context lost");
    renderer.info.reset();
    const height = (width * 9) / 16;
    if (canvas.width !== width || canvas.height !== height)
      renderer.setSize(width, height, false);
    let target = buffers.get(width);
    if (!target) {
      // At most one pair of preview / focused buffers, even after resizing.
      if (buffers.size === 2) {
        const oldest = buffers.keys().next().value!;
        buffers.get(oldest)!.dispose();
        buffers.delete(oldest);
      }
      target = targets(width, hdr, width >= 640 ? samples : 0);
      buffers.set(width, target);
    }
    u.screenHeight.value = height;
    const { reflection, image, glow } = target;
    const { position, direction, eye } = constrain(frame);
    camera.fov = frame[6];
    camera.position.copy(position);
    camera.lookAt(position.clone().add(direction));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    lighting(settings, frame[7]);
    mirror.position.copy(position);
    mirror.position.y *= -1;
    mirror.up.set(0, -1, 0);
    const reflected = position.clone().add(direction);
    reflected.y *= -1;
    mirror.lookAt(reflected);
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    mirror.updateMatrixWorld();
    u.mirrorMatrix.value.multiplyMatrices(
      mirror.projectionMatrix,
      mirror.matrixWorldInverse,
    );
    u.mirrored.value = true;
    renderer.setRenderTarget(reflection);
    renderer.render(scene, mirror);
    u.mirrored.value = false;
    u.reflection.value = reflection.texture;
    renderer.setRenderTarget(image);
    renderer.render(scene, camera);

    pixel.set(1 / width, 1 / height);
    const sun = position
      .clone()
      .addScaledVector(u.sun.value, 150)
      .project(camera);
    sunUV.set(0.5 + 0.5 * sun.x, 0.5 + 0.5 * sun.y);
    post.shafts.value = direction.dot(u.sun.value) > 0.6 ? u.twilight.value : 0;
    post.image.value = image.texture;
    post.depthMap.value = image.depthTexture!;
    post.glow.value = glow.texture;
    renderer.setRenderTarget(glow);
    renderer.render(bloom, postCamera);
    renderer.setRenderTarget(null);
    renderer.render(finish, postCamera);
    return eye;
  }
  function dispose() {
    const geometries = new Set([
      quad,
      ...scene.children.map((obj) => (obj as Mesh).geometry),
    ]);
    for (const geo of geometries) geo.dispose();
    for (const m of [
      surface,
      sparks.material,
      sky.material,
      water.material,
      shadowMaterial,
      bloom.material,
      finish.material,
    ])
      m.dispose();
    noise.dispose();
    volume.dispose();
    for (const t of buffers.values()) t.dispose();
    shadow.dispose();
    renderer.dispose();
    if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
  }
  return { canvas, draw, dispose, info: renderer.info, hdr, maxWidth };
}
