import { readTool, toolFields } from "@workanything/ade-sdk/tool";
import { series } from "../math/expression";
import { text } from "../generator/labels";
import { compute } from "../generator/compute";
import { sheetCsv, statistics, type Sheet } from "../workflow/sheet";
import { create } from "../game/threeView";
import {
  initial,
  HZ,
  keyMap,
  step,
  commands,
  type Settings,
} from "../game/garden";
import type { Application, Panel, Proposal } from "./contract";

// No channels or document sessions cross into the exported application.
// This bundle receives a projection of explicitly approved, plain data.
const model = JSON.parse(
  document.getElementById("wa-source")!.textContent!,
) as Application;
const root = document.getElementById("root")!;
const format = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 5 });
const num = (value: number) => format.format(value);
const isTeam = model.mode === "team",
  dashboard = model.mode === "dashboard";
const cleanup: (() => void)[] = [];
function element<T extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  type: T,
  content?: string,
  style?: string,
) {
  const node = document.createElement(type);
  if (content !== undefined) node.textContent = content;
  if (style) node.className = style;
  parent.appendChild(node);
  return node;
}
function failure(parent: HTMLElement, reason: unknown) {
  const node = element(
    parent,
    "p",
    reason instanceof Error ? reason.message : String(reason),
    "error",
  );
  node.role = "alert";
}
function button(parent: HTMLElement, title: string, run: () => void) {
  const b = element(parent, "button", title);
  b.addEventListener("click", run);
  return b;
}
function save(name: string, body: string, type = "application/json") {
  const a = document.createElement("a");
  a.download = name;
  const url = URL.createObjectURL(new Blob([body], { type }));
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function range(
  parent: HTMLElement,
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  change: (v: number) => void,
) {
  const row = element(parent, "label", undefined, "row");
  element(row, "span", label);
  const input = element(row, "input");
  input.type = "range";
  input.setAttribute("aria-label", label);
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  const output = element(row, "output", num(value));
  input.addEventListener("input", () => {
    output.value = num(input.valueAsNumber);
    change(input.valueAsNumber);
  });
}
function graph(parent: HTMLElement, values: number[], title: string) {
  if (!values.length || values.some((v) => !Number.isFinite(v)))
    throw Error("수치를 확인하세요.");
  const min = Math.min(...values),
    max = Math.max(...values);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 600 180");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", title);
  const line = document.createElementNS(svg.namespaceURI, "path");
  const points = values.map((v, i) => [
    (6 + (588 * i) / Math.max(1, values.length - 1)).toFixed(2),
    min === max ? "90" : (171 - (162 * (v - min)) / (max - min)).toFixed(3),
  ]);
  line.setAttribute("d", "M" + points.map(([x, y]) => x + " " + y).join("L"));
  svg.append(line);
  parent.append(svg);
  const stats = statistics(values);
  const row = element(parent, "div", undefined, "caption");
  element(row, "small", num(min) + " — " + num(max));
  element(row, "small", "평균 " + num(stats.mean));
}
function table(
  parent: HTMLElement,
  sheet: Sheet,
  panel: Panel,
  interactive: boolean,
) {
  const form = element(parent, "div", undefined, "table-head");
  const search = element(form, "input");
  search.type = "search";
  search.placeholder = "행 검색";
  search.setAttribute("aria-label", "행 검색");
  const tasks = new Map<string, Proposal["changes"][number]>();
  const status = element(form, "small");
  const original = structuredClone(sheet.rows);
  const download = button(form, interactive ? "변경안 저장" : "CSV", () => {
    if (interactive)
      save(
        "proposal.wa-changes.json",
        JSON.stringify({
          format: "workanything.cell-changes.v1",
          key: panel.key,
          source: panel.source,
          changes: [...tasks.values()],
        }),
      );
    else save("table.csv", sheetCsv(sheet), "text/csv;charset=utf-8");
  });
  download.disabled = interactive;
  const box = element(parent, "div", undefined, "table-wrap");
  const grid = element(box, "table");
  const head = element(element(grid, "thead"), "tr");
  for (const title of sheet.columns) element(head, "th", title);
  const body = element(grid, "tbody");
  const more = button(parent, "더 보기", () => {
    count += 80;
    draw();
  });
  let count = 80;
  function draw() {
    const find = search.value.toLocaleLowerCase();
    const selected = sheet.rows
      .map((row, i) => ({ row, i }))
      .filter(({ row }) =>
        row.some((v) =>
          String(v ?? "")
            .toLocaleLowerCase()
            .includes(find),
        ),
      );
    status.textContent = selected.length.toLocaleString() + "행";
    more.hidden = count >= selected.length;
    body.replaceChildren();
    for (const { row, i } of selected.slice(0, count)) {
      const tr = element(body, "tr");
      row.forEach((v, j) => {
        const td = element(tr, "td");
        if (!interactive) {
          td.textContent = String(v ?? "");
          return;
        }
        const input = element(td, "input");
        input.setAttribute("aria-label", i + 1 + "행 " + sheet.columns[j]);
        input.maxLength = 65536;
        input.value = String(v ?? "");
        const id = i + "-" + j,
          before = String(original[i][j] ?? "");
        input.dataset.changed = String(tasks.has(id));
        input.oninput = () => {
          row[j] = input.value;
          if (input.value !== before)
            tasks.set(id, { row: i, column: j, before, after: input.value });
          else tasks.delete(id);
          input.dataset.changed = String(tasks.has(id));
          download.disabled = !tasks.size || tasks.size > 2000;
          status.textContent =
            tasks.size > 2000
              ? "2,000셀 이하로 나눠 주세요."
              : tasks.size + "개 변경";
        };
      });
    }
  }
  draw();
  search.oninput = () => {
    count = 80;
    draw();
  };
}

function game(parent: HTMLElement, settings: Settings) {
  const canvas = element(parent, "canvas");
  canvas.tabIndex = 0;
  canvas.role = "application";
  canvas.setAttribute("aria-label", "플레이 영역");
  canvas.setAttribute(
    "aria-description",
    "방향키로 이동, Space로 상호작용, P로 일시정지, R로 다시 시작",
  );
  const ctrl = new AbortController(),
    signal = ctrl.signal;
  void create({ settings, canvas, signal })
    .then((engine) => {
      if (signal.aborted) {
        engine.dispose();
        return;
      }
      const down = new Set<string>();
      let state = initial(settings),
        pending = 0,
        held = 0,
        paused = false,
        raf = 0,
        last = performance.now(),
        extra = 0;
      let touch: { id: number; x: number; y: number } | undefined;
      const clear = () => {
        down.clear();
        held = pending = 0;
        touch = undefined;
      };
      const restart = () => {
        clear();
        paused = false;
        state = initial(settings);
        extra = 0;
        last = performance.now();
      };
      canvas.addEventListener(
        "keydown",
        (e) => {
          if (e.code === "KeyR") {
            restart();
            return;
          }
          if (e.code === "KeyP" && !e.repeat) {
            paused = !paused;
            clear();
            return;
          }
          if (!Object.hasOwn(keyMap, e.code)) return;
          if (state.outcome !== "running" && !e.repeat) restart();
          e.preventDefault();
          down.add(e.code);
          if (!e.repeat) pending |= keyMap[e.code];
        },
        { signal },
      );
      canvas.addEventListener("keyup", (e) => down.delete(e.code), { signal });
      canvas.addEventListener(
        "pointerdown",
        (e) => {
          if (state.outcome !== "running") restart();
          canvas.focus();
          canvas.setPointerCapture(e.pointerId);
          touch = { id: e.pointerId, x: e.clientX, y: e.clientY };
        },
        { signal },
      );
      canvas.addEventListener(
        "pointermove",
        (e) => {
          if (touch?.id !== e.pointerId) return;
          const x = e.clientX - touch.x,
            y = e.clientY - touch.y;
          held =
            (Math.abs(x) > 6 ? (x > 0 ? commands.right : commands.left) : 0) |
            (Math.abs(y) > 6 ? (y > 0 ? commands.down : commands.up) : 0);
        },
        { signal },
      );
      canvas.addEventListener(
        "pointerup",
        (e) => {
          if (touch?.id === e.pointerId && !held) pending |= commands.pulse;
          touch = undefined;
          held = 0;
        },
        { signal },
      );
      canvas.addEventListener("pointercancel", clear, { signal });
      canvas.addEventListener("blur", clear, { signal });
      document.addEventListener(
        "visibilitychange",
        () => {
          last = performance.now();
          clear();
        },
        { signal },
      );
      let shown = true;
      const view = new IntersectionObserver(([entry]) => {
        shown = entry.isIntersecting;
        last = performance.now();
      });
      view.observe(canvas);
      function tick(now: number) {
        if (signal.aborted) return;
        if (shown && !document.hidden) {
          const delta = Math.min(0.15, Math.max(0, (now - last) / 1000));
          if (!paused && state.outcome === "running") {
            extra += delta;
            while (extra >= 1 / HZ && state.outcome === "running") {
              const keys = [...down].reduce(
                (mask, code) => mask | keyMap[code],
                pending | held,
              );
              step(state, settings, keys);
              pending = 0;
              extra -= 1 / HZ;
            }
          }
          engine.render(state, settings, "world");
          canvas.dataset.tick = String(state.tick);
          canvas.dataset.x = String(state.keeper.x);
        }
        last = now;
        raf = requestAnimationFrame(tick);
      }
      signal.addEventListener(
        "abort",
        () => {
          cancelAnimationFrame(raf);
          view.disconnect();
          engine.dispose();
        },
        { once: true },
      );
      if (model.mode === "game") canvas.focus({ preventScroll: true });
      tick(performance.now());
    })
    .catch((reason) => {
      if (!signal.aborted) failure(parent, reason);
    });
  cleanup.push(() => ctrl.abort());
}
function prose(parent: HTMLElement, source: string) {
  for (const line of source.split("\n").filter(Boolean)) {
    if (line.startsWith("#")) element(parent, "h2", line.replace(/^#+\s*/, ""));
    else element(parent, "p", line);
  }
}
function render(parent: HTMLElement, panel: Panel) {
  const { data } = panel;
  if (
    model.mode !== "game" &&
    panel.title !== model.title &&
    model.mode !== "web"
  )
    element(parent, "h2", panel.title);
  if (panel.body) prose(parent, panel.body);
  switch (data.type) {
    case "play":
      game(parent, data.settings);
      break;
    case "sheet":
      table(parent, data.sheet, panel, isTeam);
      break;
    case "text":
      prose(parent, data.body);
      break;
    case "response":
      element(
        parent,
        "small",
        data.method + " · HTTP " + data.status + " · " + data.observed,
      );
      element(parent, "pre", data.body);
      break;
    case "metric":
      element(
        parent,
        "output",
        num(data.samples.at(-1)!) + " " + data.unit,
        "value",
      );
      if (data.samples.length > 1) graph(parent, data.samples, panel.title);
      break;
    case "chart": {
      element(parent, "code", "f(x) = " + data.formula);
      const stage = element(parent, "div");
      const draw = () => {
        stage.replaceChildren();
        try {
          graph(
            stage,
            series(data.formula, data.x, { a: data.a, b: data.b }),
            panel.title,
          );
        } catch (e) {
          failure(stage, e);
        }
      };
      for (const k of ["a", "b"] as const) {
        if (!new RegExp("\\b" + k + "\\b").test(data.formula)) continue;
        range(parent, k, data[k], data[k] - 5, data[k] + 5, 0.01, (n) => {
          data[k] = n;
          draw();
        });
      }
      draw();
      break;
    }
    case "tool": {
      const stage = element(parent, "div");
      const raw = readTool(data.spec);
      const fields = raw.values as Record<string, number>;
      const draw = () => {
        stage.replaceChildren();
        try {
          const result = compute(raw, { x: data.values });
          if (result.last !== undefined)
            element(stage, "output", num(result.last), "value");
          if (result.samples) graph(stage, result.samples, panel.title);
          if (result.colors) {
            const bar = element(stage, "div", undefined, "swatches");
            for (const color of result.colors) {
              const item = element(bar, "span", color);
              item.style.borderColor = color;
            }
          }
        } catch (e) {
          failure(stage, e);
        }
      };
      for (const [key, [min, max, step]] of toolFields(raw.kind))
        range(parent, text[key] ?? key, fields[key], min, max, step, (n) => {
          fields[key] = n;
          draw();
        });
      button(parent, "CSV", () => {
        try {
          save(
            "result.csv",
            sheetCsv(compute(raw, { x: data.values }).sheet),
            "text/csv;charset=utf-8",
          );
        } catch (e) {
          failure(stage, e);
        }
      });
      draw();
      break;
    }
  }
}
function clear() {
  for (const job of cleanup.splice(0)) job();
}
window.addEventListener("pagehide", clear);
root.dataset.mode = model.mode;
if (model.mode !== "game") element(root, "h1", model.title);
if (model.mode === "web") {
  const nav = element(root, "nav");
  const slot = element(root, "article");
  const open = () => {
    const current =
      model.panels.find(
        (p) => "#" + encodeURIComponent(p.key) === location.hash,
      ) ?? model.panels[0];
    clear();
    slot.replaceChildren();
    for (const a of nav.querySelectorAll("a"))
      a.setAttribute(
        "aria-current",
        String(a.hash === "#" + encodeURIComponent(current.key)),
      );
    render(slot, current);
  };
  if (model.panels.length > 1)
    for (const panel of model.panels)
      element(nav, "a", panel.title).href = "#" + encodeURIComponent(panel.key);
  window.addEventListener("hashchange", open);
  open();
} else {
  const area = element(
    root,
    "div",
    undefined,
    dashboard ? "dashboard" : "pages",
  );
  for (const panel of model.panels) render(element(area, "article"), panel);
}
if (model.mode === "lesson" && model.lesson) {
  const config = model.lesson;
  const goal = element(root, "form");
  const row = element(goal, "label", config.question);
  const answer = element(row, "input");
  answer.type = "number";
  answer.step = "any";
  answer.required = true;
  element(goal, "button", "확인").type = "submit";
  const result = element(goal, "output");
  goal.onsubmit = (e) => {
    e.preventDefault();
    result.value =
      Math.abs(answer.valueAsNumber - config.expected) <= config.epsilon
        ? "정답"
        : "다시 풀기";
  };
}
