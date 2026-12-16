import { expect as base } from "@playwright/test";
import { appendFile, copyFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { create, tool } from "./ade-inputs.mjs";
import { localHost, connect } from "./ade-computing-e2e.mjs";

const expect = base.configure({ timeout: 30000 });
export async function run(ctx) {
  let { page } = ctx;
  const { read, apply, button, mark, shot, evidence, reopen } = ctx;
  const a = await localHost(ctx, "바다", { render: true });
  let b;
  try {
    const cross = process.env.WA_ADE_SUITE === "cluster";
    b = cross
      ? await (await import("./ade-linux-compute.mjs")).linuxHost(ctx)
      : await localHost(ctx, "숲", { render: true });
    const host = {
      ...tool("devices", "실행 기기", 1950, 180),
      width: 586,
      height: 436,
    };
    const slider = {
      ...tool("parameter", "프레임", 1635, 190, {
        min: 1,
        max: 25,
        value: 4,
        step: 1,
      }),
      width: 244,
      height: 132,
    };
    const meter = {
      ...tool("metric", "렌더 결과", 2620, 190),
      width: 244,
      height: 160,
    };
    await apply(create([host, slider, meter]));
    const items = async () => (await read()).objects;
    const card = (o) =>
      page.locator('[data-object-id="' + o.id + '"] .ade').first();
    const view = () => card(host);
    const open = async (more = []) => {
      await expect(view()).toBeAttached();
      await page.evaluate(
        (detail) =>
          window.dispatchEvent(
            new CustomEvent("workanything:reveal-object", { detail }),
          ),
        { id: host.id, open: true, include: more.map((v) => v.id) },
      );
      await expect(view()).toHaveAttribute("data-zoom", "edit");
    };
    const field = (name) => view().getByLabel(name, { exact: true });
    const choose = (value) => field("기기 작업").selectOption(value);
    const rows = () => view().locator(".ade-machines-jobs button");
    const pair = async (device) => {
      await device.pair(view());
      await expect(
        view().getByText(device.name, { exact: true }),
      ).toBeVisible();
    };
    await open();
    await field("연결 코드").fill(
      "http://127.0.0.1:" + a.port + "#" + "A".repeat(43),
    );
    await button(view(), "기기 연결").click();
    await expect(view().getByRole("alert")).toContainText("만료");
    await pair(a);
    await pair(b);
    await shot("device-pair");
    await choose("simulation");
    await field("표본 수").fill("100003");
    await field("분할 수").fill("4");
    for (const device of [a, b])
      await expect(field(device.name + " 작업 수")).toHaveText("2");
    await button(view(), "실험 실행").click();
    await expect(field("평균 낙하 시간")).toBeVisible();
    await shot("device-simulation");
    await button(view(), "결과 저장").click();
    const saved = async (kind) =>
      (await items()).find((o) => o.data.ade?.kind === kind);
    await expect.poll(() => saved("compute-result")).toBeTruthy();
    const data = (await saved("compute-result")).data.ade;
    assert.equal(data.stats.count, 100003);
    assert.deepEqual(
      data.conditions.map((c) => c.input.offset),
      [0, 25000, 50001, 75002],
    );
    const theoretical =
      (Math.sqrt(20 / 9.81) * (Math.pow(1.2, 1.5) - Math.pow(0.8, 1.5))) / 0.6;
    assert.ok(Math.abs(data.stats.mean - theoretical) < 0.001);
    evidence.freeFall = data.stats;
    mark(
      "wrong grant denied; " +
        (cross ? "macOS and Linux" : "two isolated native workers") +
        " split 100003 samples into four disjoint ranges, result vs closed-form mean",
    );
    await open();
    await choose("render");
    await field("끝 프레임").fill("4");
    await expect(field("바다 작업 수")).toHaveText("2");
    await shot("device-assignment");
    if (!cross) await appendFile(b.file, "changed-after-approval");
    await button(view(), "렌더링").click();
    await expect(rows()).toHaveCount(4);
    if (cross) {
      for (let i = 0; i < 4; i++) {
        await expect(rows().nth(i)).toContainText(i % 2 ? b.name : a.name);
        await expect(rows().nth(i)).toContainText("완료", { timeout: 110000 });
      }
      await shot("cluster-assigned");
      await b.restart();
      mark(
        "four contiguous frames assigned across macOS and Linux, two per host; restarted Linux after both frames completed",
      );
    } else {
      await expect(rows().nth(1)).toContainText("원본 버전 변경");
      await expect(rows().nth(3)).toContainText("원본 버전 변경");
      await expect(rows().nth(0)).toContainText("완료");
      await expect(rows().nth(2)).toContainText("완료");
      await rows().nth(1).click();
      await shot("device-refusal");
      for (const index of [1, 3]) {
        await rows().nth(index).click();
        await field("재시도 기기").selectOption({ label: a.name });
        await button(view(), "재시도").click();
        await expect(rows().nth(index)).toContainText("완료");
      }
      await copyFile(process.env.WA_ADE_SCENE, b.file);
    }
    await rows().first().click();
    await button(view(), "재생").click();
    await expect
      .poll(() => rows().first().getAttribute("aria-pressed"))
      .toBe("false");
    await button(view(), "일시 정지").click();
    await rows().nth(3).click();
    await field("비교 프레임").selectOption({ label: "1 f 비교" });
    await field("프레임 비교 위치").press("ArrowRight");
    await expect(field("프레임 비교 위치")).toHaveValue("51");
    await shot("device-compare");
    await button(view(), "프레임 저장").click();
    await expect.poll(() => saved("render-frame")).toBeTruthy();
    const art = (await saved("render-frame")).data.ade;
    assert.equal(art.conditions.frame, 4);
    assert.equal(art.width, 1920);
    assert.equal(art.asset.digest, art.conditions.sha256);
    evidence.render = art.conditions;
    mark(
      cross
        ? "inspected frame 1 from macOS next to 4 from Linux, looped, explicitly adopted the Linux frame with matching SHA-256"
        : "changed .blend failed on one host before rendering; two failed parts retried on the healthy host; compared 1 and 4, played and adopted frame 4",
    );
    if (cross) {
      await open();
      await choose("simulation");
      await field(a.name + " 배정").uncheck();
      await field("표본 수").fill("50000000");
      await field("분할 수").fill("1");
      await b.interruptNext();
      await button(view(), "실험 실행").click();
      await expect(rows()).toHaveCount(1);
      await expect
        .poll(
          async () =>
            ["lost", "complete"].includes(
              await rows().first().getAttribute("data-phase"),
            ),
          { timeout: 35000 },
        )
        .toBe(true);
      if (await button(view(), "다시 연결").count())
        await button(view(), "다시 연결").click();
      await expect(rows().first()).toContainText("실행 중단");
      await shot("cluster-interrupted");
      await field("재시도 기기").selectOption({ label: a.name });
      await button(view(), "재시도").click();
      await expect(field("평균 낙하 시간")).toBeVisible();
      await expect(rows().first()).toContainText(a.name);
      await shot("cluster-resumed");
      mark(
        "Linux process forcibly restarted during 50M samples, recovered an interrupted receipt and resubmitted only that part to macOS",
      );
      await field("작업 묶음").selectOption({ label: "정원 · 2" });
      await button(view(), "결과 받기").click();
      await expect(rows().nth(3)).toContainText("완료", { timeout: 40000 });
      await rows().nth(3).click();
    }
    await open([slider, meter]);
    await connect(ctx, slider, "value", host, "frame");
    await connect(ctx, host, "rendered", meter, "value");
    await choose("render");
    await expect(field("연결된 프레임")).toHaveText("4");
    const out = () => card(meter).getByLabel("현재 값", { exact: true });
    await expect(out()).toHaveText("4");
    await card(slider).getByRole("slider").press("End");
    await expect(button(view(), "렌더링")).toBeDisabled();
    await expect(out()).toHaveCount(0);
    await card(slider).getByRole("slider").press("Home");
    await expect(field("연결된 프레임")).toHaveText("1");
    await expect(out()).toHaveCount(0);
    await button(view(), "렌더링").click();
    await expect(out()).toHaveText("1");
    await shot("device-probe");
    await choose("machines");
    await button(view(), "바다 연결 해제").click();
    await expect(out()).toHaveCount(0);
    mark(
      "number channel sets frame but cannot start Blender; out-of-range 25 refused; explicit frame 1 returned to a separate metric; disconnect clears it",
    );
    await a.stop();
    await a.start();
    await Promise.all([a.audit(await read()), b.audit(await read())]);
    page = await reopen();
    await open([meter]);
    await choose("machines");
    await expect(view().locator(".ade-host")).toHaveCount(0);
    await expect(out()).toHaveCount(0);
    await pair(a);
    await view().getByTitle("바다 대기열 불러오기").click();
    await button(view(), "결과 받기").click();
    await expect(out()).toHaveText("1");
    await expect(view().getByRole("img", { name: "렌더 1 f" })).toBeVisible();
    await a.audit(await read());
    await shot("device-recovered");
    mark(
      "restarted owner and Electron, explicit re-pair and receipt recovery, no device address, ID, grant, local path or repeated apply in .wa",
    );
    const g = {
      ...tool("parameter", "중력", 1635, 375, {
        min: 0.01,
        max: 49,
        value: 9.81,
        step: 0.01,
        unit: "m/s²",
      }),
      width: 244,
      height: 132,
    };
    const time = {
      ...tool("metric", "낙하 시간", 2620, 380),
      width: 244,
      height: 160,
    };
    await apply(create([g, time]));
    await open([g, time]);
    await connect(ctx, g, "value", host, "gravity");
    await connect(ctx, host, "mean", time, "value");
    await choose("simulation");
    await expect(field("연결된 중력")).toHaveText("9.81");
    await field("높이 편차").fill("0");
    await button(view(), "실험 실행").click();
    const mean = () => card(time).getByLabel("현재 값", { exact: true });
    await expect(mean()).toBeVisible();
    const seconds = async () => {
      const text = (await mean().innerText()).trim();
      assert.match(text, /^[0-9]+(?:\.[0-9]+)?\s+s$/);
      return Number.parseFloat(text);
    };
    assert.ok(Math.abs((await seconds()) - Math.sqrt(20 / 9.81)) < 0.001);
    await shot("device-gravity");
    await choose("simulation");
    await expect(field("높이 편차")).toHaveValue("0");
    await card(g).getByRole("slider").press("End");
    await expect(button(view(), "실험 실행")).toBeDisabled();
    await expect(mean()).toHaveCount(0);
    await card(g).getByRole("slider").press("Home");
    await expect(button(view(), "실험 실행")).toBeDisabled();
    for (let i = 0; i < 10; i++)
      await card(g).getByRole("slider").press("ArrowRight");
    await expect(field("연결된 중력")).toHaveText("0.11");
    await button(view(), "실험 실행").click();
    await expect(mean()).toBeVisible();
    const measured = await seconds();
    evidence.zeroSpread = {
      gravity: 0.11,
      measured,
      expected: Math.sqrt(20 / 0.11),
    };
    assert.ok(Math.abs(measured - Math.sqrt(20 / 0.11)) < 0.001);
    await a.stop("SIGKILL");
    await expect(mean()).toHaveCount(0, { timeout: 15000 });
    await choose("machines");
    await expect(view().locator(".ade-host")).toHaveCount(0);
    mark(
      "gravity channel at 9.81 and 0.11 vs independent analytic time, upper and lower rejects, cleared separate reading on physical process loss",
    );
  } finally {
    await a.stop();
    await b?.stop();
  }
}
