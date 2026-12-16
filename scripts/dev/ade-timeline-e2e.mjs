import { expect as base } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { tool, create } from "./ade-inputs.mjs";
import { connect } from "./ade-computing-e2e.mjs";

const expect = base.configure({ timeout: 20000 });
const exec = promisify(execFile);
const ffmpeg = (...args) =>
  exec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", ...args], {
    encoding: "buffer",
    maxBuffer: 16 * 1024 * 1024,
  });
async function pcm(path) {
  const { stdout } = await ffmpeg(
    "-i",
    path,
    "-af",
    "pan=mono|c0=c0",
    "-ar",
    "44100",
    "-f",
    "f32le",
    "pipe:1",
  );
  const samples = new Float32Array(
    stdout.buffer,
    stdout.byteOffset,
    stdout.length / 4,
  );
  return {
    length: samples.length,
    hash: createHash("sha256").update(stdout).digest("hex"),
    rms: (start, end) => {
      const slice = samples.slice(
        Math.round(start * 44.1),
        Math.round(end * 44.1),
      );
      assert.ok(slice.length);
      return Math.sqrt(slice.reduce((a, n) => a + n * n, 0) / slice.length);
    },
  };
}
export async function run(ctx) {
  let { page } = ctx;
  const { output, read, shot, button, apply, mark, saveTo, reopen, evidence } =
    ctx;
  const video = join(output, "motion.webm"),
    wave = join(output, "bell.wav");
  await ffmpeg(
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=480x270:rate=25:duration=4",
    "-c:v",
    "libvpx-vp9",
    "-cpu-used",
    "8",
    "-pix_fmt",
    "yuv420p",
    video,
  );
  await ffmpeg(
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=44100:duration=3",
    "-ac",
    "1",
    "-c:a",
    "pcm_s16le",
    wave,
  );
  const film = {
    ...tool("timeline", "영상 · 사운드", 1800, 200),
    width: 716,
    height: 552,
  };
  const image = {
    ...tool("art", "봄 연출", 2650, 1100, { concept: 0 }),
    width: 460,
    height: 370,
  };
  const hidden = { ...tool("art", "공유 안 함", 3650, 1100, { concept: 1 }) };
  hidden.data.private = true;
  const time = {
    ...tool("parameter", "위치", 1460, 220, {
      min: 0,
      max: 10,
      value: 1.5,
      step: 0.1,
    }),
    width: 240,
    height: 144,
  };
  const meter = {
    ...tool("metric", "현재 장면", 2590, 202),
    width: 240,
    height: 170,
  };
  const level = {
    ...tool("metric", "음량", 2590, 444),
    width: 240,
    height: 175,
  };
  await apply(create([film, image, hidden, time, meter, level]));
  const card = (o) =>
    page.locator('[data-object-id="' + o.id + '"] .ade').first();
  const view = () => card(film);
  const main = () => view().locator(".ade-film");
  const field = (title) => view().getByLabel(title, { exact: true });
  const click = (title) => button(view(), title).click();
  const items = async () => (await read()).objects;
  const data = async () =>
    (await items()).find((s) => s.id === film.id).data.ade.score;
  const ready = () => expect(main()).toHaveAttribute("data-ready", "true");
  const mode = (next) => field("미디어 작업").selectOption(next);
  const go = async (open = true, include = []) => {
    await expect(view()).toBeAttached();
    await page.evaluate(
      (detail) =>
        window.dispatchEvent(
          new CustomEvent("workanything:reveal-object", { detail }),
        ),
      { id: film.id, open, include: include.map((o) => o.id) },
    );
    await expect(view()).toHaveAttribute(
      "data-zoom",
      open ? "edit" : "preview",
    );
    if (open) await ready();
  };
  const set = async (name, value) => {
    const input = field(name);
    await input.fill(String(value));
    await input.press("Enter");
    await expect(input).toHaveValue(String(value));
  };
  const saveMix = async (name) => {
    const done = await saveTo(name + ".wav");
    await click("WAV 저장");
    const file = await done();
    return pcm(file);
  };
  await go();
  await field("미디어 파일").setInputFiles(video);
  await expect(view().locator("video")).toBeVisible();
  await ready();
  await set("시작 (ms)", 100);
  await set("끝 (ms)", 3100);
  await field("장면 이름").fill("리듬 연구");
  await field("장면 이름").press("Enter");
  await field("연출 메모").fill("4박 뒤 장면 전환");
  await click("연출 메모 적용");
  await expect
    .poll(async () => (await data()).shots[0].note)
    .toBe("4박 뒤 장면 전환");
  await click("자료에서 추가");
  const list = view().locator(".ade-cue-sources");
  await expect(list.getByText(hidden.title)).toHaveCount(0);
  await button(list, image.title).click();
  await expect.poll(async () => (await data()).shots.length).toBe(2);
  await expect
    .poll(
      async () =>
        (await items()).filter(
          (o) => o.data.timeline === film.id && o.data.fromId === image.id,
        ).length,
    )
    .toBe(1);
  await ready();
  await mode("board");
  await set("표시 시간 (ms)", 1600);
  await click("앞으로");
  await expect
    .poll(async () => (await data()).shots[1].title)
    .toBe("리듬 연구");
  await click("뒤로");
  await expect
    .poll(async () => (await data()).shots[0].title)
    .toBe("리듬 연구");
  await shot("timeline-board");
  await mode("edit");
  await field("재생 위치").press("Home");
  await field("미디어 파일").setInputFiles(wave);
  await expect(field("페이드 인 (ms)")).toBeVisible();
  await ready();
  await set("페이드 인 (ms)", 120);
  await set("페이드 아웃 (ms)", 100);
  const sources = (await data()).sources;
  assert.equal(sources.length, 3);
  assert.equal(sources[1].ref, image.id);
  assert.ok(!sources[1].preview && !sources[1].asset);
  assert.equal(
    sources[2].asset.digest,
    createHash("sha256")
      .update(await readFile(wave))
      .digest("hex"),
  );
  assert.ok(sources[2].peaks.length >= 500);
  mark(
    "actual VP9 edit, attached reference from the canvas, private image excluded, ordered shots and notes, imported PCM with saved original SHA-256",
  );
  const lane = () => button(view(), "bell.wav 파형");
  const drag = async (start, end) => {
    const box = await lane().boundingBox();
    assert.ok(box);
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * start, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * end, y, { steps: 12 });
    await page.mouse.up();
  };
  await drag(0.2, 0.7);
  await expect(view().locator(".ade-wave-region")).toBeVisible();
  await set("구간 시작 (ms)", 600);
  await set("구간 끝 (ms)", 2100);
  await shot("timeline-wave");
  await click("편곡 분기");
  await expect(field("편곡 이름")).toBeVisible();
  await set("편곡 음량", 0.25);
  await set("반복 수", 2);
  await field("편곡 역재생").check();
  await expect
    .poll(async () => (await data()).sections[0].edits[0].reverse)
    .toBe(true);
  await click("A 원곡");
  const original = await saveMix("original");
  await click("B 편곡");
  const alternate = await saveMix("alternate");
  const relative = alternate.rms(850, 1700) / original.rms(850, 1700);
  assert.equal(original.length, Math.ceil(4600 * 44.1));
  assert.ok(Math.abs(relative - 0.25) < 0.001);
  assert.ok(Math.abs(alternate.rms(250, 550) - original.rms(250, 550)) < 1e-7);
  assert.ok(
    Math.abs(alternate.rms(2200, 2800) - original.rms(2200, 2800)) < 1e-7,
  );
  assert.equal(alternate.rms(3100, 4500), 0);
  assert.ok(original.rms(5, 18) < 0.2 * original.rms(260, 500));
  evidence.audio = {
    original: original.hash,
    alternate: alternate.hash,
    relative,
    frames: original.length,
  };
  await shot("timeline-mix");
  await click("재생");
  await expect(main()).toHaveAttribute("data-playing", "true");
  await expect
    .poll(async () => Number(await field("재생 위치").inputValue()))
    .toBeGreaterThan(790);
  const before = Number(await field("재생 위치").inputValue());
  await click("A 원곡");
  const after = Number(await field("재생 위치").inputValue());
  assert.ok(after >= before && after - before < 400);
  await expect(main()).toHaveAttribute("data-playing", "true");
  await click("일시 정지");
  await click("B 편곡");
  await click("B 채택");
  await expect.poll(async () => (await data()).sections[0].active).toBe(true);
  await ready();
  const adopted = await saveMix("adopted");
  assert.equal(adopted.hash, alternate.hash);
  mark(
    "waveform drag and exact span, live A/B switching at the current time, FFmpeg PCM independent levels inside and outside the section, fade and trailing silence, adopted WAV matches preview",
  );

  await field("재생 위치").press("Home");
  await click("전체 화면");
  await expect(view()).toHaveAttribute("data-zoom", "full");
  await click("재생");
  await expect
    .poll(async () => Number(await field("재생 위치").inputValue()))
    .toBeGreaterThan(360);
  const drift = await main().evaluate((element) => {
    const video = element.querySelector("video");
    const cursor = element.querySelector(".ade-film-bar input").valueAsNumber;
    return {
      at: cursor,
      video: video.currentTime * 1000,
      playing: !video.paused,
    };
  });
  evidence.sync = drift;
  assert.equal(drift.playing, true);
  assert.ok(Math.abs(drift.video - drift.at - 100) < 100);
  await shot("timeline-live");
  await click("일시 정지");
  await page.keyboard.press("Escape");
  await expect(view()).toHaveAttribute("data-zoom", "edit");
  await click("재생");
  await expect(main()).toHaveAttribute("data-playing", "true");
  await page.keyboard.press("Escape");
  await expect(view()).toHaveAttribute("data-zoom", "preview");
  await expect(view().locator("video")).toHaveCount(0);
  await go(false);
  await page.mouse.move(726, 492);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 134);
  await page.keyboard.up("Control");
  await expect(view()).toHaveAttribute("data-zoom", "overview");
  await expect(
    view().locator("video,audio,button:visible,textarea:visible"),
  ).toHaveCount(0);
  await expect(view().locator(".ade-film-preview")).toBeVisible();
  await shot("timeline-overview");
  await go(true);
  await expect(main()).toHaveAttribute("data-playing", "false");
  mark(
    "overview kept the saved timeline preview, disposed media playback and returned to edit paused",
  );
  page = await reopen();
  await go(true, [time, meter, level]);
  assert.equal((await saveMix("reopened")).hash, adopted.hash);
  mark(
    "actual muted video synchronized to audio clock with a 100ms source offset, full screen, released on exit, restarted owner and exact same decoded waveform after reopen",
  );
  await connect({ ...ctx, page }, time, "value", film, "time");
  await connect({ ...ctx, page }, film, "shot", meter, "value");
  await connect({ ...ctx, page }, film, "level", level, "value");
  const reading = (o) => card(o).getByLabel("현재 값", { exact: true });
  await expect(field("재생 위치")).toHaveValue("1500");
  await expect(reading(meter)).toHaveText("1");
  await expect(main()).toHaveAttribute("data-playing", "false");
  await click("재생");
  await expect(reading(level)).toBeVisible();
  await shot("timeline-connected");
  await click("일시 정지");
  await expect(reading(level)).toHaveCount(0);
  const seek = () => card(time).getByRole("slider");
  await seek().press("End");
  await expect(view().getByRole("alert")).toContainText("탐색 위치");
  await expect(reading(meter)).toHaveCount(0);
  await seek().press("Home");
  await expect(field("재생 위치")).toHaveValue("0");
  await field("재생 위치").press("End");
  await expect(reading(meter)).toHaveText("2");
  await mode("mix");
  await click("채택 취소");
  assert.equal((await saveMix("original-again")).hash, original.hash);
  await lane().press("Enter");
  await set("음량", 0.75);
  await mode("mix");
  await expect(
    view().getByRole("status").filter({ hasText: "원곡 변경" }),
  ).toBeVisible();
  await expect(button(view(), "B 채택")).toBeDisabled();
  await mode("edit");
  await drag(0.4, 0.8);
  await set("구간 시작 (ms)", 1000);
  await set("구간 끝 (ms)", 2000);
  await click("구간 삭제");
  await expect.poll(async () => (await data()).sounds.length).toBe(2);
  const cut = await saveMix("gap");
  assert.equal(cut.rms(1050, 1950), 0);
  assert.ok(cut.rms(2100, 2400) > 0.04);
  mark(
    "time input cannot autoplay, play publishes a separate RMS and shot, bad time clears reading, stale arrangement refused, FFmpeg confirms the cut left a gap with intact following sound",
  );
}
