// Observe the SVG output and chart during real pointer input. Sampling is read-only.
import assert from "node:assert/strict";
import { setLocalMotion } from "./ade-inputs.mjs";
import { expect as base } from "@playwright/test";
const expect = base.configure({ timeout: 12000 });

export async function run({ page, read, evidence, shot, mark, button }) {
  const initial = (await read()).objects;
  const item = (key) => initial.find((o) => o.data.ade?.tool === key);
  const parameter = item("parameter");
  const field = page
    .locator('[data-object-id="' + parameter.id + '"]')
    .getByRole("slider");
  const series = page.locator(".signal-plot path").last();
  const wires = page.locator('[data-channel="state"] [data-ade-flow] > circle');
  await expect(series).toBeVisible();
  await expect(wires).toHaveCount(2);
  const initialPath = await series.getAttribute("d");
  const box = await field.boundingBox();
  const stored = async () =>
    (await read()).objects.find((o) => o.id === parameter.id).data.ade.value;
  const start = await stored();
  const check = async (system, local = false) => {
    const reduce = system || local;
    await page.emulateMedia({
      reducedMotion: system ? "reduce" : "no-preference",
    });
    await expect
      .poll(() =>
        wires.evaluateAll((cs) =>
          cs.every((c) => getComputedStyle(c).visibility === "hidden"),
        ),
      )
      .toBe(true);
    await wires.evaluateAll((cs) => {
      const sample = { on: true, frames: [], last: 0 };
      window.motionSample = sample;
      const watch = (t) => {
        if (!sample.on) return;
        const slider = document.querySelector(
          ".signal-parameter input[type=range]",
        );
        const position = (c) => {
          if (getComputedStyle(c).visibility !== "visible") return null;
          const line = c.closest("g.connector").querySelector("path");
          const left = line
            .getPointAtLength(0)
            .matrixTransform(line.getScreenCTM()).x;
          const right = line
            .getPointAtLength(line.getTotalLength())
            .matrixTransform(line.getScreenCTM()).x;
          return Math.round(
            (100 * (c.getScreenCTM().e - left)) / (right - left),
          );
        };
        sample.frames.push([
          Math.round(t),
          slider.valueAsNumber,
          ...cs.map(position),
        ]);
        if (sample.frames.length < 240) requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    });
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.88, box.y + box.height / 2, {
      steps: 60,
    });
    const rows = await page.evaluate(() => {
      const { frames } = window.motionSample;
      window.motionSample.on = false;
      delete window.motionSample;
      return frames;
    });
    const values = new Set(rows.map((row) => row[1]));
    assert.ok(
      values.size >= 8,
      "a continuous drag must provide multiple values",
    );
    const result = [2, 3].map((i) => {
      const frames = rows.map((r) => r[i]).filter((v) => v !== null);
      if (reduce) assert.equal(frames.length, 0);
      else {
        assert.ok(
          Math.min(...frames) < 35 && Math.max(...frames) > 70,
          JSON.stringify(frames),
        );
        assert.ok(frames.every((v) => v >= -2 && v <= 102));
      }
      return {
        frames: frames.length,
        ...(frames.length
          ? { from: Math.min(...frames), to: Math.max(...frames) }
          : {}),
      };
    });
    await expect.poll(() => series.getAttribute("d")).not.toBe(initialPath);
    await expect.poll(stored).toBe(start);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect.poll(() => series.getAttribute("d")).toBe(initialPath);
    await expect.poll(stored).toBe(start);
    return {
      system,
      local,
      motion: !reduce,
      values: values.size,
      spanMs: rows.at(-1)[0] - rows[0][0],
      wires: result,
    };
  };
  evidence.activity = [await check(false), await check(true)];
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await setLocalMotion(page, true);
  evidence.activity.push(await check(false, true));
  await page.evaluate(
    (id) =>
      window.dispatchEvent(
        new CustomEvent("workanything:reveal-object", { detail: { id } }),
      ),
    parameter.id,
  );
  await expect(
    page.getByRole("button", { name: "출력 연결", exact: true }),
  ).toBeVisible();
  const stopped = await page.evaluate(() => {
    const button = document.querySelector('.ade-plug[data-side="out"]');
    return {
      world: document.querySelector(".canvas-world").getAnimations().length,
      toolbar: getComputedStyle(
        document.querySelector(".canvas-context-toolbar"),
      ).animationName,
      handle: getComputedStyle(button, "::before").animationName,
      transition: getComputedStyle(button, "::before").transitionDuration,
    };
  });
  assert.deepEqual(stopped, {
    world: 0,
    toolbar: "none",
    handle: "none",
    transition: "0s",
  });
  evidence.devicePreference = stopped;
  await shot("motion-device");
  await setLocalMotion(page, false);
  const after = await field.boundingBox();
  Object.assign(box, after);
  evidence.activity.push(await check(false));
  mark(
    "device setting alone stopped data markers and camera and control motion while actual samples changed, re-enabling restored both delivery markers",
  );

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, {
    steps: 7,
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(() =>
      wires.evaluateAll((cs) =>
        cs.every((c) => getComputedStyle(c).visibility === "hidden"),
      ),
    )
    .toBe(true);
  await page.mouse.up();
  await expect.poll(stored).not.toBe(start);
  await shot("motion-reduced");
  await button(page, "실행 취소").click();
  await expect.poll(stored).toBe(start);
  mark(
    "two delivery markers reach downstream nodes during sustained input; reduced motion and live preference changes stop movement; chart still updates, Escape and undo both restore the initial value",
  );
}
