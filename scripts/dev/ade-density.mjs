// Paired, reproducible local interaction measurement. Time is observed from
// Chromium input to the frame callback after a matching DOM update. This
// does not measure network time, compositing, or a physical display.
import { expect as base } from "@playwright/test";
import assert from "node:assert/strict";
import { tool } from "./ade-inputs.mjs";
const expect = base.configure({ timeout: 40000 });
const rows = 100;
const stats = (values) => {
  const t = [...values].sort((a, b) => a - b);
  const at = (p) =>
    Number(t[Math.max(0, Math.ceil(p * t.length) - 1)]?.toFixed(2));
  return { count: t.length, median: at(0.5), p95: at(0.95), max: at(1) };
};

export async function density({
  wire,
  open,
  owner,
  prepare,
  obj,
  doc,
  mark,
  shot,
  evidence,
}) {
  const groups = Array.from({ length: rows }, (_, i) => {
    const x = 150 + (i % 10) * 1740,
      y = 220 + Math.floor(i / 10) * 880;
    const knob = {
      ...tool("parameter", "계수 " + (i + 1), x, y, {
        min: 0,
        max: 4,
        step: 0.01,
        value: 1.25,
      }),
      width: 244,
      height: 132,
    };
    const fn = {
      ...tool("formula", "실험 " + (i + 1), x + 322, y, {
        formula: "a * x",
        from: 0,
        to: 2,
        count: 201,
      }),
      width: 260,
      height: 132,
    };
    const meter = {
      ...tool("metric", "결과 " + (i + 1), x + 660, y - 42),
      width: 388,
      height: 228,
    };
    return [
      knob,
      fn,
      meter,
      wire(knob, "value", fn, "a"),
      wire(fn, "samples", meter, "series", "state", "wa.series/v1"),
    ];
  });
  // A second witness stays visible while its connected source and function
  // are on the other side of the document.
  const [first, fn, plot] = groups[0];
  const [far, , remote] = groups.at(-1);
  const witness = {
    ...tool("metric", "멀리 있는 결과", far.x + 660, far.y + 240),
    width: 388,
    height: 228,
  };
  const canvas = await prepare([
    ...groups.flat(),
    witness,
    wire(fn, "samples", witness, "series", "state", "wa.series/v1"),
  ]);
  const page = await open(owner, canvas, "density", {
    viewport: { width: 1420, height: 910 },
  });
  const test = (evidence.density = {
    cards: 301,
    wires: 201,
    steps: 60,
    document:
      "one separate canvas, 100 parameter/formula/metric groups and a distant consumer",
    unit: "ms",
  });
  try {
    const jump = async (item) => {
      await page.evaluate(
        (id) =>
          window.dispatchEvent(
            new CustomEvent("workanything:reveal-object", { detail: { id } }),
          ),
        item.id,
      );
      await expect(obj(page, item)).toBeInViewport({ ratio: 0.99 });
      await expect(obj(page, item).locator(".ade")).toBeVisible();
    };
    const settle = () =>
      page.evaluate(async () => {
        await document.fonts.ready;
        for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame);
      });
    await jump(fn);
    const knob = obj(page, first).getByRole("slider"),
      meter = obj(page, plot);
    const top = () => meter.locator(".signal-y span").first();
    await expect(top()).toHaveText("2.5");
    await expect(knob).toBeVisible();
    await settle();
    const inventory = () =>
      page.evaluate(() => ({
        bodies: document.querySelectorAll(".canvas-surface .ade").length,
        fields: document.querySelectorAll(".signal-parameter input[type=range]")
          .length,
        nodes: document.querySelectorAll(".canvas-surface *").length,
        dpr: devicePixelRatio,
        viewport: [innerWidth, innerHeight],
      }));
    test.initial = await inventory();
    const start = await meter.boundingBox();
    await page.mouse.move(1200, 134);
    await page.evaluate(() => {
      const trace = { times: [], moving: true };
      window.adePanSample = trace;
      const tick = (t) => {
        if (trace.moving) {
          trace.times.push(t);
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    });
    for (const sign of [1, -1]) {
      for (let i = 0; i < 30; i++) await page.mouse.wheel(sign * 3, 0);
      if (sign === 1) {
        await expect
          .poll(async () => start.x - (await meter.boundingBox()).x)
          .toBeCloseTo(90, 0);
        test.panPixels = start.x - (await meter.boundingBox()).x;
      }
    }
    await settle();
    const frames = await page.evaluate(() => {
      const trace = window.adePanSample;
      trace.moving = false;
      delete window.adePanSample;
      return trace.times.slice(1).map((t, i) => t - trace.times[i]);
    });
    assert(frames.length >= 16);
    test.pan = stats(frames);
    assert(Math.abs(start.x - (await meter.boundingBox()).x) < 1);
    const box = await knob.boundingBox();
    await meter.evaluate((el, id) => {
      const field = document.querySelector(
        '[data-object-id="' + id + '"] input[type=range]',
      );
      const readout = el.querySelector(".signal-y span");
      const trace = { deltas: [], samples: 0 };
      let begin;
      function onInput() {
        trace.samples++;
        begin = performance.now();
      }
      const rendered = new MutationObserver(() => {
        if (begin === undefined) return;
        if (
          Math.abs(parseFloat(readout.textContent) - field.valueAsNumber * 2) >
          1e-6
        )
          return;
        const at = begin;
        begin = undefined;
        requestAnimationFrame(() => trace.deltas.push(performance.now() - at));
      });
      rendered.observe(readout, {
        characterData: true,
        subtree: true,
        childList: true,
      });
      field.addEventListener("input", onInput, true);
      window.adeReadSample = () => {
        rendered.disconnect();
        field.removeEventListener("input", onInput, true);
        return trace;
      };
    }, first.id);
    await page.mouse.move(box.x + 12, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 14, box.y + box.height / 2, {
      steps: 60,
    });
    const end = Number(await knob.inputValue());
    await expect
      .poll(async () => Number(await top().textContent()))
      .toBeCloseTo(end * 2, 4);
    await settle();
    const { deltas, samples } = await page.evaluate(() => {
      const v = window.adeReadSample();
      delete window.adeReadSample;
      return v;
    });
    assert(deltas.length >= 15);
    test.drag = { inputs: samples, ...stats(deltas) };
    await page.mouse.up();
    await expect
      .poll(async () => (await doc(canvas, first)).data.ade.value)
      .toBeCloseTo(end, 4);
    await shot(page, "density-near");
    await jump(remote);
    await expect(
      obj(page, witness).locator(".signal-y span").first(),
    ).toHaveText(String(Number((end * 2).toFixed(4))));
    await expect(
      obj(page, remote).locator(".signal-y span").first(),
    ).toHaveText("2.5");
    test.far = await inventory();
    await shot(page, "density-far");
    await jump(fn);
    await expect
      .poll(async () => Number(await top().textContent()))
      .toBeCloseTo(end * 2, 4);
    test.return = await inventory();
    for (const view of [test.initial, test.far, test.return]) {
      if (process.env.WA_ADE_MEASURE_BASELINE === "1")
        assert.equal(view.bodies, 301);
      else {
        assert(
          view.bodies < 10,
          "an unselected offscreen signal should be suspended",
        );
        assert(
          view.nodes < 200,
          "offscreen signal containers should leave the DOM",
        );
      }
    }
    test.last = { value: end, observed: Number(await top().textContent()) };
    const sidebar = page.locator(".canvas-navigator");
    const tally = () =>
      sidebar.evaluate((root) => {
        const list = Array.from(root.querySelectorAll(".navigator-object"));
        return {
          rows: list.length,
          hidden: list.filter((row) => row.closest("[hidden]")).length,
          nodes: root.querySelectorAll("*").length,
        };
      });
    const nav = (test.navigator = { hierarchy: await tally() });
    await sidebar.locator(".navigator-cables > button").click();
    nav.connections = await tally();
    await sidebar.getByRole("button", { name: "검색", exact: true }).click();
    await sidebar.getByLabel("캔버스 검색", { exact: true }).fill("계수 100");
    nav.search = await tally();
    await sidebar.getByRole("button", { name: "사이드바 접기" }).click();
    nav.closed = await tally();
    await sidebar
      .getByRole("button", { name: "하이어라키", exact: true })
      .click();
    nav.reopened = await tally();
    assert.equal(nav.closed.hidden, 0);
    // The connections toggle is itself a navigable row.
    assert.equal(nav.hierarchy.rows, 301 + 1);
    assert.equal(nav.connections.rows, 502 + 1);
    assert.equal(nav.reopened.rows, 502 + 1);
    assert.equal(nav.closed.rows, 0);
    assert(nav.search.rows > 0 && nav.search.rows < 10);
    for (const sample of Object.values(nav)) assert.equal(sample.hidden, 0);
    mark(
      "301 ADE objects, 201 wires, real scrolling and sustained slider input, distant consumer and return value checked against the saved source",
    );
  } finally {
    await page.context().close();
  }
}
