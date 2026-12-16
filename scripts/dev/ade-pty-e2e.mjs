import { expect as base } from "@playwright/test";
import { create } from "./ade-inputs.mjs";
import { controls, native, enableRuntime } from "./ade-live-input.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
export async function run(ctx) {
  const { page, read, apply, shot, mark, evidence, button } = ctx;
  const expect = base.configure({ timeout: 24000 });
  const term = native("terminal", "작업 셸", 4100, 450);
  const { id } = term;
  const { live, edit, show, full, esc, far } = controls(ctx, () => page);
  const panel = () => live(id);
  await enableRuntime(ctx, page);
  // Capture only this fixture's text for assertions. No machine paths or
  // terminal transcripts are copied to the evidence file.
  await page.evaluate((id) => {
    window.adeAttached = new Set();
    window.adeLast = "";
    window.addEventListener("workanything-terminal-transcript", (event) => {
      if (event.detail.objectId !== id) return;
      window.adeAttached.add(event.detail.terminalId);
      window.adeLast = event.detail.text;
    });
  }, id);
  const seen = async (phrase) =>
    expect
      .poll(() =>
        page.evaluate((phrase) => window.adeLast.includes(phrase), phrase),
      )
      .toBe(true);
  const one = async () =>
    expect.poll(() => page.evaluate(() => window.adeAttached.size)).toBe(1);
  const status = () => panel().locator(".live-terminal");
  const type = async (command) => {
    await panel().locator(".xterm-screen").click();
    await page.keyboard.type(command);
    await page.keyboard.press("Enter");
  };
  await apply(create([term]));
  await edit(id);
  await expect(status()).toHaveAttribute("data-state", "running");
  await expect(status().locator(".terminal-status")).toContainText(
    "내 입력 제어권",
  );
  await full(id);
  const seed = 10000 + Number.parseInt(randomUUID().slice(0, 3), 16);
  await type(
    "export PS1='$ ' ; export WA_DEMO_SEED=" +
      seed +
      " ; printf '\\033[2J\\033[H'; printf 'first=%s\\n' $((WA_DEMO_SEED + 39))",
  );
  await seen("first=" + (seed + 39));
  await one();
  await shot("terminal-input");
  await type("sleep 1 ; printf 'later=%s\\n' $((WA_DEMO_SEED + 41))");
  await esc(id);
  await esc(id, "preview");
  await expect(panel().locator("button:visible")).toHaveCount(0);
  await far(id);
  await expect(panel().locator(".xterm-screen")).toHaveCount(0);
  await expect(status()).toHaveAttribute("data-rendering", "false");
  await page.waitForTimeout(1250);
  await show(id);
  await expect(status()).toHaveAttribute("data-state", "running");
  await seen("later=" + (seed + 41)).catch(async (e) => {
    console.log(
      await page.evaluate(() => ({
        commands: window.adeLast.includes("sleep 1"),
        output: window.adeLast.includes("later="),
        closing: window.adeLast.includes("41))"),
        sessions: window.adeAttached.size,
      })),
    );
    throw e;
  });
  await edit(id);
  await type("printf 'again=%s\\n' $((WA_DEMO_SEED + 43))");
  await seen("again=" + (seed + 43));
  await one();
  await shot("terminal-return");
  const data = JSON.stringify((await read()).objects.find((o) => o.id === id));
  assert.ok(
    !data.includes("WA_DEMO_SEED") &&
      !data.includes("again=") &&
      !data.includes("terminalId"),
  );
  await button(panel(), "터미널 종료").click();
  await expect(status()).not.toHaveAttribute("data-state", "running");
  await far(id);
  await show(id);
  await expect(status()).toHaveAttribute("data-state", /exited|stopped/);
  await one();
  evidence.pty = {
    seed,
    first: seed + 39,
    later: seed + 41,
    again: seed + 43,
    sessions: 1,
    privateBindingSaved: false,
  };
  mark(
    "opt-in terminal, actual PTY input in focus, thumbnail disposed xterm only, background output returned, same environment and one device binding, stopped shell stayed stopped",
  );
}
