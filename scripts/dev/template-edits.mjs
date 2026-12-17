// Exercise the same owner and command API as an external agent. Never open
// the SQLite file from this test or grant execution to changed source.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";

export const examples = [
  "오브젝트 연결",
  "React · 반지름과 넓이",
  "달빛 정원 · 게임 개발",
  "Three.js · 작은 블록 월드",
  "shadcn/ui 쇼케이스",
];

export async function editTemplate(cli, output, canvas) {
  const inspect = (...args) =>
    cli("template", "inspect", "--canvas", canvas, ...args);
  const { template, objects, revision } = await inspect();
  assert(template);
  const get = (name) =>
    objects.find((item) => item.tool === name || item.kind === name);
  const field = (item, path, value, find) => ({
    id: item.id,
    path,
    value,
    find,
  });
  const changes = [];
  const read = async (id, path) =>
    (await inspect("--object", id, "--path", path)).value;
  switch (template) {
    case "game-playtest":
      changes.push(
        field(
          get("game"),
          "/data/ade/gameSource",
          '"power": 1.25,',
          '"power": 1,',
        ),
      );
      changes.push(field(get("game"), "/data/ade/design/palette/0", "#215ac9"));
      changes.push(field(get("parameter"), "/data/ade/value", 4.2));
      break;
    case "plan-balance":
      changes.push(
        field(get("simulation"), "/data/ade/trialPlan/arms/0/delta/hp", 55),
      );
      changes.push(field(get("simulation"), "/data/ade/trialPlan/count", 40));
      break;
    case "plan-release":
      changes.push(field(get("planning"), "/data/ade/capacity/fixed", 700000));
      break;
    case "ui-booking":
    case "ui-responsive":
      changes.push(
        field(
          objects.find((o) => o.kind === "ui-design" && !o.baseId),
          "/data/uiDesign/elements/title/text",
          template === "ui-booking" ? "오후의 잔향" : "새벽의 잔향",
        ),
      );
      break;
    case "game-lighting": {
      const view = objects.find((o) => o.view === "overlook");
      const key = "/data/ade/levelSource/files/settings.json";
      const settings = JSON.parse(await read(view.id, key));
      changes.push(
        field(view, key, JSON.stringify({ ...settings, tint: [0.1, 0.5, 1] })),
      );
      break;
    }
    case "ade-game":
      changes.push(
        field(get("code"), "/text", '"critical": 0.22', '"critical": 0.18'),
      );
      changes.push(
        field(get("markdown"), "/text", "# 저녁 정원", "# 달빛 정원"),
      );
      break;
    case "ade-channels":
      changes.push(field(get("formula"), "/data/ade/formula", "cos(2*pi*a*x)"));
      changes.push(field(get("parameter"), "/data/ade/value", 2));
      break;
    case "ade-web":
      changes.push(field(get("html"), "/text", "#6d28d9", "#2559d6"));
      changes.push(field(get("parameter"), "/data/ade/value", 75));
      break;
    case "html-threejs":
      changes.push(field(get("html"), "/text", "WASD 산책", "WASD 이동"));
      break;
    case "shadcn-showcase": {
      const card = objects.find((o) => o.title === "화면 조립 시작하기");
      const nodes = await read(card.id, "/data/progressiveUi/ui/elements");
      const key = Object.keys(nodes).find(
        (k) => nodes[k].props?.text === "화면 조립 시작하기",
      );
      assert(key);
      changes.push(
        field(
          card,
          "/data/progressiveUi/ui/elements/" + key + "/props/text",
          "화면 조립 실습",
        ),
      );
      break;
    }
    default:
      throw Error("Missing template coverage: " + template);
  }
  const input = path.join(output, template + "-edit.json");
  await writeFile(input, JSON.stringify(changes));
  const edit = (...args) =>
    cli(
      "template",
      "edit",
      "--canvas",
      canvas,
      "--input",
      input,
      "--expected-revision",
      revision,
      ...args,
    );
  const draft = await edit("--dry-run");
  assert(!draft.saved && draft.operations > 0);
  assert.equal((await inspect()).revision, revision);
  await edit();
  const after = await inspect();
  assert.notEqual(after.revision, revision);
  for (const change of changes) {
    const saved = await read(change.id, change.path);
    if (change.find) assert(saved.includes(change.value));
    else assert.deepEqual(saved, change.value);
  }
  console.log(
    "Agent edit",
    template,
    changes.map((c) => c.path),
  );
  return template;
}

// Called only with a disposable edited copy, in an independent profile.
export async function replayEdits(page, expect, open, shot) {
  const surface = page.locator(".canvas-surface:visible");
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).first();
  for (const name of [...examples, "플레이 테스트", "밸런스 실험"]) {
    await open(name);
    console.log("Opening edited", name);
    if (name === examples[0]) {
      await expect(surface.getByRole("slider", { name: "주파수" })).toHaveValue(
        "2",
      );
      await expect(surface.locator(".signal-function .katex")).toContainText(
        "cos",
      );
    } else if (name === examples[1] || name === examples[3]) {
      const item = surface.getByTestId("object-html");
      const start = item.getByRole("button", { name: /실행$/ });
      await start.first().click();
      const frame = item
        .frameLocator("iframe:not(.html-object-auto-preview)")
        .frameLocator("#renderer");
      if (name === examples[1]) {
        await expect(
          frame.getByRole("slider", { name: "원의 반지름" }),
        ).toBeVisible({ timeout: 25000 });
        await expect(frame.locator("body")).toHaveCSS(
          "color",
          "rgb(109, 40, 217)",
        );
        await expect(
          surface.getByRole("slider", { name: "반지름" }),
        ).toHaveValue("75");
      } else {
        await expect(frame.locator("#help")).toContainText("WASD 산책", {
          timeout: 25000,
        });
        await expect(frame.locator("canvas")).toBeVisible();
      }
    } else if (name === examples[4]) {
      await expect(
        surface
          .getByTestId("object-ui-screen")
          .first()
          .frameLocator("iframe")
          .getByText("화면 조립 실습", { exact: true }),
      ).toBeVisible();
    } else if (name === "밸런스 실험") {
      const sim = surface.locator('[data-ade="simulation"]');
      await sim.dblclick();
      await expect(sim.getByLabel("A hp", { exact: true })).toHaveValue("1255");
      await expect(sim.getByRole("spinbutton", { name: "횟수" })).toHaveValue(
        "40",
      );
      await button("기준 + 세 안 병렬 실행").click();
      await expect(
        sim.locator(".ade-trial-summary [data-signature]"),
      ).toHaveCount(4, { timeout: 35000 });
      await page.keyboard.press("Escape");
      await expect(surface.locator('[data-ade="record"]')).toHaveAccessibleName(
        "전투 · 40 × 4",
      );
    } else {
      const game = surface.locator('[data-ade="game"]');
      await game.click();
      await button("빌드 · 플레이").click();
      await expect(game.locator(".garden-console")).toHaveAttribute(
        "data-connected",
        "true",
        { timeout: 35000 },
      );
    }
    await shot("edited-" + name.replaceAll("/", "-"));
    await button("문서함으로").click();
  }
}
