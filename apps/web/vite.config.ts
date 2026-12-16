import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import pdfAssets from "./pdfAssets";
import tailwindcss from "@tailwindcss/vite";
import progressiveFrameAssets from "./progressiveFrameAssets";
import ideLanguageAssets from "./ideLanguageAssets";

export default defineConfig(({ command }) => {
  const target = new URL(
    `http://${command === "serve" ? (process.env.WA_BIND ?? "127.0.0.1:4780") : "127.0.0.1:4780"}`,
  );
  if (target.username || target.password)
    throw new Error("WA_BIND에는 IP 주소와 포트만 지정하세요.");
  if (target.hostname === "0.0.0.0") target.hostname = "127.0.0.1";
  if (target.hostname === "[::]") target.hostname = "[::1]";
  const port =
    command === "serve" ? Number(process.env.WA_DEV_PORT ?? 5173) : 5173;
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("WA_DEV_PORT는 1~65535 포트 번호여야 합니다.");
  return {
    plugins: [
      react(),
      pdfAssets(),
      tailwindcss(),
      progressiveFrameAssets(),
      ideLanguageAssets(),
    ],
    server: {
      port,
      strictPort: true,
      proxy: { "/api": { target: target.origin, ws: true } },
    },
    build: { sourcemap: true, manifest: true },
    optimizeDeps: {
      include: [
        "sql.js",
        "typescript-language-service",
        "ajv",
        "ajv/dist/2019",
        "ajv/dist/2020",
        "ajv-formats",
        "nerdamer",
        "mathjs",
        "mathjs/number",
        "quickjs-emscripten-core",
        "@jitl/quickjs-wasmfile-release-sync",
      ],
    },
    worker: { format: "es", plugins: () => [ideLanguageAssets()] },
  };
});
