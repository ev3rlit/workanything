#!/usr/bin/env node
import { parseArgs } from "node:util";
const { values } = parseArgs({
  options: {
    window: { type: "string" },
    pid: { type: "string" },
    title: { type: "string" },
    label: { type: "string" },
  },
  strict: true,
});
const token = process.env.WA_NATIVE_WINDOW_OPERATOR_TOKEN;
if (!token || token.length < 32)
  throw Error("private WA_NATIVE_WINDOW_OPERATOR_TOKEN이 필요합니다");
const base = new URL(
  process.env.WA_NATIVE_WINDOW_LOCAL_URL ?? "http://127.0.0.1:4789",
);
if (
  !["http:", "https:"].includes(base.protocol) ||
  !["127.0.0.1", "[::1]"].includes(base.hostname) ||
  base.username ||
  base.password ||
  base.search ||
  base.hash ||
  base.pathname !== "/"
)
  throw Error(
    "등록 endpoint는 credential 없는 명시적 loopback URL이어야 합니다",
  );
const response = await fetch(new URL("/operator/register", base), {
  method: "POST",
  redirect: "error",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    windowId: values.window,
    pid: Number(values.pid),
    title: values.title,
    label: values.label,
    confirmation: "register-exact-window",
  }),
  signal: AbortSignal.timeout(5000),
});
const result = await response.json();
if (!response.ok) throw Error(`${result.code}: ${result.message}`);
console.log(JSON.stringify(result));
