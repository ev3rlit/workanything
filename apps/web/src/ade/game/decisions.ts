import { z } from "zod";
import {
  compileDecision,
  readDecision,
  type Decision,
  type Condition,
  type Choice,
} from "@workanything/ade-sdk/decision";
import { domain, type Fields } from "../decisions/logic";
import type { Design } from "./garden";

export const books = {
  animation: {
    name: "애니메이션",
    labels: {
      walk: "걷기",
      pulse: "파동",
      weak: "지침",
      idle: "대기",
      clear: "완료",
      fade: "사라짐",
    },
  },
  behavior: {
    name: "행동 트리",
    labels: { seek: "추적", orbit: "순찰", retreat: "후퇴", drain: "머무르기" },
  },
  quest: {
    name: "목표",
    labels: { collect: "별빛 모으기", cleanse: "정화", home: "귀환" },
  },
} as const;
export type Book = keyof typeof books;
export type Action<K extends Book> = keyof (typeof books)[K]["labels"] & string;
const field = (
  label: string,
  min: number,
  max: number,
  initial: number,
  step = 1,
  unit = "",
) => ({ label, range: [min, max] as const, initial, step, unit });
const shared = {
  hp: field("내 체력", 0, 100, 30, 0.1, "%"),
  echo: field("상대 체력", 0, 100, 30, 0.1, "%"),
  stars: field("별빛", 0, 12, 1),
  left: field("남은 별빛", 0, 12, 0),
  choice: field("선택지", 0, 2, 1),
  seconds: field("경과 시간", 0, 60, 5, 0.1, "초"),
};
export const fields: Record<Book, Fields> = {
  behavior: { distance: field("거리", 0, 16, 2, 0.01, "m"), ...shared },
  quest: { ...shared, done: field("정화", 0, 1, 1) },
  animation: {
    moving: field("이동", 0, 1, 1),
    pulse: field("파동", 0, 1, 1),
    hurt: field("충돌", 0, 1, 1),
    won: field("성공", 0, 1, 1),
    ended: field("종료", 0, 1, 1),
    ...shared,
  },
};
function policy(key: Book) {
  return z
    .custom<Decision>(
      (v) => {
        try {
          readDecision(v, domain(fields[key], books[key].labels));
          return true;
        } catch {
          return false;
        }
      },
      { message: books[key].name + " 전이와 조건을 확인하세요." },
    )
    .nullish();
}
export const machineSchema = z.strictObject({
  animation: policy("animation"),
  behavior: policy("behavior"),
  quest: policy("quest"),
});
export function preset(key: Book, design: Design): Decision {
  const rule = (
    then: string,
    field: string,
    op: Condition["op"],
    value: number,
    other: Condition[] = [],
  ) => ({ id: then, then, all: [{ field, op, value }, ...other] });
  if (key === "animation")
    return {
      rules: [
        rule("clear", "won", "eq", 1),
        rule("fade", "ended", "eq", 1),
        rule("pulse", "pulse", "eq", 1),
        rule("weak", "hp", "le", 100 * design.returnAt),
        rule("walk", "moving", "eq", 1),
      ],
      otherwise: "idle",
    };
  if (key === "behavior")
    return {
      rules: [
        ...(design.behavior === "guard"
          ? [
              rule("orbit", "distance", "gt", 2.5, [
                { field: "stars", op: "eq", value: 0 },
              ]),
            ]
          : design.behavior === "evade"
            ? [
                rule("retreat", "echo", "le", 100 * design.fleeAt, [
                  { field: "distance", op: "lt", value: Math.sqrt(5) },
                ]),
              ]
            : []),
        rule("seek", "distance", "gt", 0.84),
      ],
      otherwise: "drain",
    };
  return {
    rules: [
      ...(design.objective === "echo"
        ? []
        : [rule("collect", "left", "gt", 0)]),
      ...(design.objective === "light"
        ? []
        : [rule("cleanse", "done", "eq", 0)]),
    ],
    otherwise: "home",
  };
}
export function tableFor(key: Book, design: Design) {
  return design.machines?.[key] ?? preset(key, design);
}
const compile = (key: Book, d: Design) =>
  compileDecision(tableFor(key, d), domain(fields[key], books[key].labels));
const make = (design: Design) => ({
  quest: compile("quest", design),
  animation: compile("animation", design),
  behavior: compile("behavior", design),
});
const cache = new WeakMap<Design, ReturnType<typeof make>>();
export function resolveBooks(design: Design) {
  let current = cache.get(design);
  if (!current) {
    current = make(design);
    cache.set(design, current);
  }
  return current;
}
export type Observation = {
  previous: string;
  choice: Choice;
  values: Record<string, number>;
};
export type ObservationSet = Partial<Record<Book, Observation>>;
