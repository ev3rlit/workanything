import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import ideLanguageAssets from "../web/ideLanguageAssets";
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: { sourcemap: true },
  worker: { format: "es", plugins: () => [ideLanguageAssets()] },
});
