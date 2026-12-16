import { existsSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { test } from "@playwright/test";

const inherited = process.env.WA_TEST_RUN_ACTIVE === "1";
const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const timestamp = new Date()
  .toISOString()
  .replaceAll(":", "-")
  .replaceAll(".", "-");
export const TEST_RUN_DIR = process.env.WA_TEST_RUN_DIR
  ? resolve(process.env.WA_TEST_RUN_DIR)
  : join(
      repository,
      ".analysis/product-tests/runs",
      `${timestamp}-${process.pid}-${randomUUID().slice(0, 8)}`,
    );
if (!inherited && existsSync(TEST_RUN_DIR))
  throw new Error(
    `기존 검증 증거를 덮어쓰지 않습니다. 새 WA_TEST_RUN_DIR을 지정하세요: ${TEST_RUN_DIR}`,
  );
mkdirSync(TEST_RUN_DIR, { recursive: true, mode: 0o700 });
chmodSync(TEST_RUN_DIR, 0o700);
process.env.WA_TEST_RUN_DIR = TEST_RUN_DIR;
process.env.WA_TEST_RUN_ACTIVE = "1";
if (!inherited) {
  writeFileSync(
    join(TEST_RUN_DIR, "run.json"),
    JSON.stringify(
      {
        startedAt: new Date().toISOString(),
        baseURL: process.env.WA_TEST_URL ?? "http://127.0.0.1:4780",
        artifacts: TEST_RUN_DIR,
      },
      null,
      2,
    ) + "\n",
    { encoding: "utf8", flag: "wx" },
  );
  console.info(`검증 근거: ${TEST_RUN_DIR}`);
}
// Preserve every attempt while keeping the first run's documented filenames.
export function attemptArtifact(name: string): string {
  const { repeatEachIndex, retry } = test.info();
  return artifactPath(
    (repeatEachIndex ? repeatEachIndex + "-" : "") +
      (retry ? "retry-" + retry + "-" : "") +
      name,
  );
}

export function artifactPath(name: string): string {
  if (
    name.includes("/") ||
    name.includes("\\") ||
    name === "." ||
    name === ".."
  )
    throw new Error("근거 파일명에는 경로를 넣을 수 없습니다");
  const path = join(TEST_RUN_DIR, name);
  if (existsSync(path))
    throw new Error(`기존 근거 파일을 덮어쓰지 않습니다: ${path}`);
  return path;
}
