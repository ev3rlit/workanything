import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { IdeSnapshot, IdeSnapshotFile } from "./canvasIde";
import { archiveIdeSnapshot, readIdeRunArchive } from "./canvasIdeRunArchive";

const binaryRef = "/api/assets/00000000-0000-0000-0000-000000000001";
async function sha(bytes: Uint8Array | string) {
  const value = typeof bytes === "string" ? strToU8(bytes) : bytes;
  return [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new Uint8Array(value)),
    ),
  ]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}
async function identity(snapshot: Omit<IdeSnapshot, "id">) {
  return sha(
    JSON.stringify({
      projectId: snapshot.projectId,
      entryId: snapshot.entryId,
      entryPath: snapshot.entryPath,
      profileId: snapshot.profileId,
      profileVersion: snapshot.profileVersion,
      ...(snapshot.lockFileId ? { lockFileId: snapshot.lockFileId } : {}),
      files: snapshot.files,
    }),
  );
}
async function fixture() {
  const binary = new Uint8Array([0, 255, 13, 10, 128, 1]);
  const values = [
    {
      id: "html",
      path: "index.html",
      mediaType: "text/html",
      text: '\ufeff<!doctype html>\r\n<script type="module" src="./src/main.js"></script>\r\n',
    },
    {
      id: "js",
      path: "src/main.js",
      mediaType: "text/javascript",
      text: `// literal asset: ${binaryRef}\r\nconsole.log('한글 😀');\r\n`,
    },
    {
      id: "csv",
      path: "data/items.csv",
      mediaType: "text/csv",
      text: '\ufeffname;value\r\n"문자;값";2\r\n\r\n',
    },
    {
      id: "lock",
      path: "dependencies.lock.json",
      mediaType: "application/json",
      text: '{"profile":"web-static","version":1}\n',
    },
  ];
  const files: IdeSnapshotFile[] = await Promise.all(
    values.map(async (file) => ({
      id: file.id,
      path: file.path,
      mediaType: file.mediaType,
      encoding: "utf-8",
      text: file.text,
      digest: await sha(file.text),
    })),
  );
  files.push({
    id: "binary",
    path: "assets/sample.bin",
    mediaType: "application/octet-stream",
    encoding: "binary",
    assetRef: binaryRef,
    digest: await sha(binary),
  });
  const input: Omit<IdeSnapshot, "id"> = {
    projectId: "project",
    entryId: "main",
    entryPath: "index.html",
    profileId: "static",
    profileVersion: 1,
    lockFileId: "lock",
    files,
    createdAt: "2026-10-24T00:00:00.000Z",
  };
  return {
    snapshot: { ...input, id: await identity(input) } as IdeSnapshot,
    binary,
  };
}
function changedManifest(bytes: Uint8Array, change: (manifest: any) => void) {
  const files = unzipSync(bytes),
    manifest = JSON.parse(strFromU8(files["manifest.json"]));
  change(manifest);
  files["manifest.json"] = strToU8(JSON.stringify(manifest));
  return zipSync(files);
}

describe("immutable IDE run source archives", () => {
  it("round-trips exact UTF-8/BOM/CRLF, lock, relative imports and binary bytes without the original API", async () => {
    const { snapshot, binary } = await fixture();
    let reads = 0;
    const bytes = await archiveIdeSnapshot(snapshot, async (ref) => {
      expect(ref).toBe(binaryRef);
      reads++;
      return binary;
    });
    const restored = await readIdeRunArchive(bytes);
    expect(reads).toBe(1);
    expect(restored.snapshot).toEqual(snapshot);
    expect(restored.binaries.get(binaryRef)).toEqual(binary);
    expect(
      restored.snapshot.files.find((file) => file.id === "js")!.text,
    ).toContain(`literal asset: ${binaryRef}`);
    const files = unzipSync(bytes),
      manifest = JSON.parse(strFromU8(files["manifest.json"]));
    expect(manifest.namespace).toBe("workanything.ide-run-archive.v1");
    expect(manifest.version).toBe(1);
    expect(manifest.snapshot.files[0]).not.toHaveProperty("text");
    expect(files["source/index.html"]).toEqual(
      strToU8(snapshot.files[0].text!),
    );
  });

  it("whitelists archival metadata and rejects private fields injected into an archive", async () => {
    const { snapshot, binary } = await fixture();
    (snapshot as any).hostToken = "NEVER_EXPORT_HOST_KEY";
    (snapshot as any).config = { origin: "http://localhost:4792", pid: 123 };
    (snapshot.files[0] as any).runtimeOnly = { token: "NEVER_EXPORT_HOST_KEY" };
    const bytes = await archiveIdeSnapshot(snapshot, async () => binary),
      manifestText = strFromU8(unzipSync(bytes)["manifest.json"]);
    expect(manifestText).not.toContain("NEVER_EXPORT_HOST_KEY");
    expect(manifestText).not.toContain("localhost");
    expect(manifestText).not.toContain("runtimeOnly");
    await expect(
      readIdeRunArchive(
        changedManifest(bytes, (manifest) => {
          manifest.snapshot.config = { key: "injected" };
        }),
      ),
    ).rejects.toThrow("manifest");
  });

  it("detects source hash, snapshot identity and missing-source tampering", async () => {
    const { snapshot, binary } = await fixture(),
      bytes = await archiveIdeSnapshot(snapshot, async () => binary),
      files = unzipSync(bytes);
    files["source/src/main.js"] = strToU8("changed");
    await expect(readIdeRunArchive(zipSync(files))).rejects.toThrow("SHA-256");
    await expect(
      readIdeRunArchive(
        changedManifest(bytes, (manifest) => {
          manifest.snapshot.id = "f".repeat(64);
        }),
      ),
    ).rejects.toThrow("snapshot ID");
    const missing = unzipSync(bytes);
    delete missing["source/assets/sample.bin"];
    await expect(readIdeRunArchive(zipSync(missing))).rejects.toThrow("누락");
    await expect(
      archiveIdeSnapshot(snapshot, async () => new Uint8Array([7])),
    ).rejects.toThrow("SHA-256");
  });

  it("rejects unknown versions, unsafe paths and duplicate logical file identities", async () => {
    const { snapshot, binary } = await fixture(),
      bytes = await archiveIdeSnapshot(snapshot, async () => binary);
    await expect(
      readIdeRunArchive(
        changedManifest(bytes, (manifest) => {
          manifest.version = 2;
        }),
      ),
    ).rejects.toThrow("버전");
    for (const invalid of [
      "../escape.js",
      "x/../escape.js",
      "/absolute",
      "x\\y",
      "x%2fy",
      "x\u0085y",
    ]) {
      const bad = structuredClone(snapshot);
      bad.files[0].path = invalid;
      await expect(archiveIdeSnapshot(bad, async () => binary)).rejects.toThrow(
        "경로",
      );
      await expect(
        readIdeRunArchive(
          zipSync({
            "manifest.json": strToU8("{}"),
            [`source/${invalid}`]: new Uint8Array(),
          }),
        ),
      ).rejects.toThrow("경로");
    }
    await expect(
      readIdeRunArchive(
        changedManifest(bytes, (manifest) => {
          manifest.snapshot.files[1].id = manifest.snapshot.files[0].id;
        }),
      ),
    ).rejects.toThrow("중복");
    await expect(
      readIdeRunArchive(
        changedManifest(bytes, (manifest) => {
          manifest.snapshot.files[1].path = manifest.snapshot.files[0].path;
        }),
      ),
    ).rejects.toThrow("중복");
  });

  it("rejects duplicate ZIP names before files are inflated", async () => {
    const bytes = zipSync({
      "source/a.txt": strToU8("a"),
      "source/b.txt": strToU8("b"),
      "manifest.json": strToU8("{}"),
    });
    const needle = strToU8("source/b.txt");
    let matches = 0;
    for (let index = 0; index <= bytes.length - needle.length; index++) {
      if (needle.every((value, offset) => bytes[index + offset] === value)) {
        bytes[index + 7] = "a".charCodeAt(0);
        matches++;
      }
    }
    expect(matches).toBe(2);
    await expect(readIdeRunArchive(bytes)).rejects.toThrow("중복");
  });

  it("enforces file/count/aggregate/input budgets before decompressing oversized sources", async () => {
    const { snapshot, binary } = await fixture();
    const large = structuredClone(snapshot);
    large.files[0].text = "a".repeat(1_000_001);
    await expect(archiveIdeSnapshot(large, async () => binary)).rejects.toThrow(
      "크기",
    );
    const many = structuredClone(snapshot);
    many.files = Array.from({ length: 513 }, (_, index) => ({
      ...snapshot.files[0],
      id: `file_${index}`,
      path: `file_${index}.html`,
    }));
    await expect(archiveIdeSnapshot(many, async () => binary)).rejects.toThrow(
      "512",
    );
    await expect(
      readIdeRunArchive(new Uint8Array(64 * 1024 * 1024 + 1)),
    ).rejects.toThrow("64MiB");
    await expect(
      readIdeRunArchive(
        zipSync({
          "manifest.json": strToU8("{}"),
          "source/large.txt": new Uint8Array(1_000_001),
        }),
      ),
    ).rejects.toThrow("크기");
    const bomb: Record<string, Uint8Array> = { "manifest.json": strToU8("{}") };
    for (let index = 0; index < 17; index++)
      bomb[`source/${index}.bin`] = new Uint8Array(1_000_000);
    await expect(readIdeRunArchive(zipSync(bomb))).rejects.toThrow("16MiB");
  });
  it("rejects malformed UTF-8 and contradictory binary references instead of producing lossy recovery", async () => {
    const { snapshot, binary } = await fixture(),
      invalid = structuredClone(snapshot);
    invalid.files[1].text = "\ud800";
    invalid.files[1].digest = await sha(invalid.files[1].text);
    invalid.id = await identity(invalid);
    await expect(
      archiveIdeSnapshot(invalid, async () => binary),
    ).rejects.toThrow("UTF-8");
    const archive = await archiveIdeSnapshot(snapshot, async () => binary),
      raw = unzipSync(archive);
    raw["source/src/main.js"] = new Uint8Array([255]);
    const manifest = JSON.parse(strFromU8(raw["manifest.json"]));
    manifest.snapshot.files[1].bytes = 1;
    manifest.snapshot.files[1].digest = await sha(raw["source/src/main.js"]);
    raw["manifest.json"] = strToU8(JSON.stringify(manifest));
    await expect(readIdeRunArchive(zipSync(raw))).rejects.toThrow("UTF-8");
    const contradiction = structuredClone(snapshot),
      first = contradiction.files.find((file) => file.encoding === "binary")!;
    contradiction.files.push({
      ...first,
      id: "different-binary",
      path: "assets/contradiction.bin",
      digest: "f".repeat(64),
    });
    await expect(
      archiveIdeSnapshot(contradiction, async () => binary),
    ).rejects.toThrow("같은 자산 참조");
  });
});
