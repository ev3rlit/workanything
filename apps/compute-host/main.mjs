import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import { computeHost } from "./server.mjs";

try {
  const {
    values: { config },
  } = parseArgs({ options: { config: { type: "string" } } });
  if (!config) throw Error("CONFIG");
  const host = computeHost(JSON.parse(readFileSync(config, "utf8")));
  await host.start();
  console.log("실행 기기 대기 중 · 전용 폴더의 pair.txt로 연결하세요.");
  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    await host.close();
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
} catch (error) {
  console.error(
    error.code === "EADDRINUSE"
      ? "기기 포트를 이미 사용 중입니다."
      : error.message === "PRIVATE_ROOT_REQUIRED"
        ? "소유자만 접근할 수 있는 전용 폴더를 사용하세요."
        : "실행 기기 설정과 전용 폴더를 확인하세요.",
  );
  process.exitCode = 1;
}
