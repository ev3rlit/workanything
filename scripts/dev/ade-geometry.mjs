// Original, small, closed bipyramid. All four encodings share the exact same
// geometry so measurements can be compared across independent production loaders.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
export const points = [
  [0, 1.42, 0],
  [-0.8, 0, -0.42],
  [0.8, 0, -0.42],
  [0.8, 0, 0.42],
  [-0.8, 0, 0.42],
  [0, -0.51, 0],
];
export const faces = [
  [0, 2, 1],
  [0, 3, 2],
  [0, 4, 3],
  [0, 1, 4],
  [5, 1, 2],
  [5, 2, 3],
  [5, 3, 4],
  [5, 4, 1],
];
const indices = faces.flat(),
  values = points.flat();
const obj =
  [
    "o Prism",
    ...points.map((p) => "v " + p.join(" ")),
    ...faces.map((f) => "f " + f.map((i) => i + 1).join(" ")),
  ].join("\n") + "\n";
const usd = `#usda 1.0
(
    defaultPrim = "Crystal"
    metersPerUnit = 1
    upAxis = "Y"
)
def Xform "Crystal" {
    def Mesh "Prism" {
        int[] faceVertexCounts = [${faces.map(() => 3).join(", ")}]
        int[] faceVertexIndices = [${indices.join(", ")}]
        point3f[] points = [${points.map((p) => "(" + p.join(", ") + ")").join(", ")}]
        uniform token subdivisionScheme = "none"
    }
}
`;
const fbx = `; FBX 7.4.0 project file
; WorkAnything - original prism
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
Objects:  {
\tGeometry: 11, "Geometry::Prism", "Mesh" {
\t\tVertices: *${values.length} {
\t\t\ta: ${values.join(",")}
\t\t}
\t\tPolygonVertexIndex: *${indices.length} {
\t\t\ta: ${faces.flatMap(([a, b, c]) => [a, b, -c - 1]).join(",")}
\t\t}
\t\tGeometryVersion: 124
\t}
\tModel: 12, "Model::Prism", "Mesh" {
\t\tVersion: 232
\t}
}
Connections:  {
\tC: "OO",11,12
\tC: "OO",12,0
}
`;
const positions = Buffer.from(new Float32Array(values).buffer);
const triangles = Buffer.from(new Uint16Array(indices).buffer);
const blob = Buffer.concat([positions, triangles]);
const gltf = JSON.stringify({
  asset: { version: "2.0", generator: "WorkAnything" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ name: "Prism", mesh: 0 }],
  meshes: [
    { primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] },
  ],
  materials: [
    {
      pbrMetallicRoughness: {
        baseColorFactor: [0.04, 0.54, 0.96, 1],
        metallicFactor: 0.1,
        roughnessFactor: 0.36,
      },
    },
  ],
  buffers: [{ uri: "crystal.bin", byteLength: blob.length }],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: positions.length, target: 34962 },
    {
      buffer: 0,
      byteOffset: positions.length,
      byteLength: triangles.length,
      target: 34963,
    },
  ],
  accessors: [
    {
      bufferView: 0,
      componentType: 5126,
      count: points.length,
      type: "VEC3",
      min: [-0.8, -0.51, -0.42],
      max: [0.8, 1.42, 0.42],
    },
    {
      bufferView: 1,
      componentType: 5123,
      count: indices.length,
      type: "SCALAR",
      min: [0],
      max: [5],
    },
  ],
});
function radiance() {
  const rows = Array.from({ length: 8 }, (_, y) =>
    Buffer.from([
      2,
      2,
      0,
      16,
      144,
      60 + 12 * y,
      144,
      125,
      144,
      205 - y * 19,
      144,
      129,
    ]),
  );
  return Buffer.concat([
    Buffer.from("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 8 +X 16\n"),
    ...rows,
  ]);
}
export const fixtures = {
  "crystal.obj": obj,
  "crystal.usd": usd,
  "crystal.fbx": fbx,
  "crystal.gltf": gltf,
  "crystal.bin": blob,
  "cool.hdr": radiance(),
};
export async function geometry(dir, evidence) {
  const output = {};
  for (const [key, bytes] of Object.entries(fixtures)) {
    const target = path.join(dir, key);
    output[key] = target;
    await writeFile(target, bytes);
    evidence.hashes[key] = createHash("sha256").update(bytes).digest("hex");
  }
  return output;
}
