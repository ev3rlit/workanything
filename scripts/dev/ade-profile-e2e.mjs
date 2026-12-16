import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export async function run({
  page,
  read,
  apply,
  focus,
  add,
  shot,
  button,
  mark,
  evidence,
  reopen,
}) {
  const list = async () => (await read()).objects;
  const game = (await list()).find((o) => o.data.ade?.tool === "game");
  const card = (id) =>
    page.locator('[data-object-id="' + id + '"] .ade').first();
  const select = async (id, open = false, include) =>
    page.evaluate(
      (detail) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail }),
        ),
      { id, open, include },
    );
  const toolbar = () => page.getByRole("toolbar", { name: "오브젝트 도구" });
  const item = await add("profiler", "프로파일러");
  await apply([
    {
      type: "patch",
      id: item.id,
      changes: { x: game.x + game.width + 66, y: game.y + 50 },
    },
  ]);
  const panel = () => card(item.id),
    body = () => panel().locator(".ade-profiler");
  const source = () =>
    panel().getByRole("combobox", { name: "측정 대상", exact: true });
  const frames = () => panel().locator("[data-counter=ms]");
  const count = async () =>
    Number(await frames().getAttribute("data-count", { timeout: 1600 }));
  const wire = async () =>
    (await list()).find(
      (o) => o.data.toId === item.id && o.data.channel?.input === "profile",
    );
  await expect
    .poll(
      async () => {
        await select(item.id, true, [game.id, item.id]);
        return panel().evaluate((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.x > innerWidth / 2 &&
            r.right < innerWidth &&
            r.bottom < innerHeight
          );
        });
      },
      { intervals: [200, 450, 500, 700] },
    )
    .toBe(true);
  await expect(source()).toBeVisible();
  await expect(button(panel(), "측정 기록")).toBeDisabled();
  await source().selectOption({ label: game.title });
  await expect.poll(wire).toBeTruthy();
  assert.equal((await wire()).data.channel.contract, "wa.profile/v1");
  await source().selectOption("");
  await expect.poll(wire).toBeFalsy();
  await source().selectOption({ label: game.title });
  await expect(body()).toHaveAttribute("data-state", "waiting");
  await panel()
    .getByLabel("목표 프레임 속도", { exact: true })
    .selectOption("30");
  await expect
    .poll(
      async () =>
        (await list()).find((o) => o.id === item.id).data.ade.targetFps,
    )
    .toBe(30);
  await select(game.id, false, [game.id, item.id]);
  await button(toolbar(), "빌드 · 플레이").click();
  const runtime = card(game.id).locator(".garden-console");
  await expect(runtime).toHaveAttribute("data-running", "true", {
    timeout: 30000,
  });
  await expect(body()).toHaveAttribute("data-state", "connected");
  await expect.poll(count, { timeout: 18000 }).toBeGreaterThan(44);
  assert.equal((await card(game.id).innerText()).trim(), "");
  assert.equal(
    await card(game.id)
      .locator("button,input,output,select,meter,[role=toolbar]")
      .count(),
    0,
  );
  await shot("profile-live");
  await button(toolbar(), "일시정지").click();
  await expect(runtime).toHaveAttribute("data-running", "false");
  await expect(body()).toHaveAttribute("data-state", "connected");
  // Model a page returning from sleep before the 1.5 s timer has run. Only
  // advance wall time inside the restoration event. The producer, channel,
  // subscriptions, rendered state and all browser timers remain real.
  const restored = await body().evaluate(async (element) => {
    const original = Date.now;
    const before = element.dataset.state;
    const samples = element
      .querySelector("[data-counter=ms]")
      ?.getAttribute("data-count");
    const shift = 2000;
    const started = performance.now();
    try {
      Date.now = () => original() + shift;
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      );
    } finally {
      Date.now = original;
    }
    // Observe React after the external store notification, before the TTL timer.
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    return {
      wallTimeShiftMs: shift,
      elapsedMs: Math.round(performance.now() - started),
      before,
      after: element.dataset.state,
      sameSamples:
        samples ===
        element.querySelector("[data-counter=ms]")?.getAttribute("data-count"),
    };
  });
  evidence.resume = restored;
  assert.equal(restored.before, "connected");
  assert.equal(restored.after, "stale");
  assert.ok(restored.sameSamples);
  mark(
    "persisted pageshow with a two-second wall-time shift expired the paused channel on return and preserved the sampled graph",
  );
  const pausedSamples = await count();
  await button(toolbar(), "재개").click();
  await expect(runtime).toHaveAttribute("data-running", "true");
  await expect(body()).toHaveAttribute("data-state", "connected");
  await expect.poll(count, { timeout: 12000 }).toBeGreaterThan(pausedSamples);
  await button(toolbar(), "일시정지").click();
  await expect(runtime).toHaveAttribute("data-running", "false");
  await expect(body()).toHaveAttribute("data-state", "stale", {
    timeout: 5000,
  });
  const n = await count();
  evidence.resume.beforeCount = pausedSamples;
  evidence.resume.afterCount = n;
  mark(
    "fresh samples reconnected the expired profiler before a normal timer expiry",
  );
  await select(item.id, true, [game.id, item.id]);
  await expect(button(panel(), "측정 기록")).toBeEnabled();
  await expect(body()).toContainText("측정 중지");
  assert.equal(await count(), n);
  mark(
    "independent profiler, remove and reselect source, 30 fps target, real play without HUD, pause, timeout and retained graph",
  );
  const overflow = await body().evaluate((el) => ({
    x: el.scrollWidth - el.clientWidth,
    y: el.scrollHeight - el.clientHeight,
  }));
  evidence.overflow = overflow;
  assert.deepEqual(overflow, { x: 0, y: 0 });
  await shot("profile-paused");
  await button(panel(), "전체 화면").click();
  await expect(panel()).toHaveAttribute("data-zoom", "full");
  const cursor = panel().getByRole("slider", { name: "프레임 탐색" });
  await cursor.focus();
  await cursor.press("Home");
  await cursor.press("ArrowRight");
  await expect(cursor).toHaveValue("1");
  await expect(panel().locator(".ade-frame-info")).toContainText("#");
  evidence.inspected = await frames().locator("output").innerText();
  await shot("profile-focus");
  await cursor.blur();
  await button(panel(), "전체 화면 나가기").click();
  await expect(panel()).toHaveAttribute("data-zoom", "edit");
  await button(panel(), "측정 기록").click();
  const saved = async () =>
    (await list()).find((o) => o.data.ade?.kind === "profile");
  await expect.poll(saved).toBeTruthy();
  const result = await saved(),
    data = result.data.ade;
  const counters = (evidence.counters = {});
  assert.equal(
    evidence.inspected,
    Number(data.profile[1].ms).toLocaleString("ko-KR", {
      maximumFractionDigits: 2,
    }) + " ms",
  );
  assert.equal(data.profile.length, n);
  assert.equal(data.environment.engine, "three");
  assert.equal(data.targetFps, 30);
  const digest = (rows) =>
    createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  evidence.rawDigest = digest(data.profile);
  evidence.environment = data.environment;
  evidence.sourceVersions = data.sourceVersions;
  assert.deepEqual(
    data.sourceVersions.map((v) => v.objectId).sort(),
    [game.id, game.data.ade.entryId, game.data.ade.sourceId].sort(),
  );
  for (const key of ["ms", "cpu", "gpu", "memory"]) {
    const values = data.profile
      .flatMap((o) => (Object.hasOwn(o, key) ? [o[key]] : []))
      .sort((a, b) => a - b);
    const line = card(result.id).locator("[data-counter=" + key + "]");
    if (!values.length) {
      assert.ok(key === "gpu" || key === "memory");
      await expect(line).toContainText("측정 불가");
      assert.equal(data.measurements[key + "P95"], undefined);
      counters[key] = null;
    } else {
      const p95 = values[Math.ceil((values.length * 95) / 100) - 1];
      assert.equal(data.measurements[key + "P95"], p95);
      await expect(line).toHaveAttribute("data-p95", String(p95));
      await expect(line).toHaveAttribute("data-count", String(values.length));
      counters[key] = { p95, maximum: values.at(-1), count: values.length };
    }
  }
  assert.ok(counters.ms.p95 > 0);
  assert.equal(
    data.measurements.slow,
    data.profile.filter((o) => o.ms > 1000 / 30 + 0.1).length,
  );
  await shot("profile-saved");
  mark(
    "all available saved counters independently sorted, missing samples excluded, source, entry and table versions linked",
  );
  const validator = await add("verification", "검증");
  const check = card(validator.id);
  await check
    .getByRole("combobox", { name: "검증 대상", exact: true })
    .selectOption(result.id);
  await check
    .getByRole("combobox", { name: "검사 방법", exact: true })
    .selectOption("performance");
  const outcomes = (evidence.limits = []);
  for (const [limit, status] of [
    [0, "failed"],
    [Math.ceil(counters.ms.p95) + 1, "passed"],
  ]) {
    const reports = async () =>
      (await list()).filter(
        (o) =>
          o.data.ade?.kind === "verification-run" &&
          o.data.ade.sourceId === validator.id,
      );
    await check
      .getByLabel("p95 한도 · ms", { exact: true })
      .fill(String(limit));
    await button(check, "검사").click();
    await expect
      .poll(async () => (await reports()).length)
      .toBe(outcomes.length + 1);
    const report = (await reports()).find((o) => o.data.ade.status === status);
    assert.equal(report.data.ade.measurements.p95, counters.ms.p95);
    outcomes.push({
      limit,
      status,
      measured: report.data.ade.measurements.p95,
    });
  }
  await shot("profile-budget");
  page = await reopen();
  assert.equal(digest((await saved()).data.ade.profile), evidence.rawDigest);
  await select(item.id, true);
  await expect(button(panel(), "측정 기록")).toBeDisabled();
  await expect(frames()).toHaveCount(0);
  await select(result.id, true);
  await expect(card(result.id).locator("[data-counter=ms]")).toHaveAttribute(
    "data-count",
    String(n),
  );
  mark(
    "failed and passed frame budgets, same trace after .wa reopen, runtime values absent until new execution",
  );
}
