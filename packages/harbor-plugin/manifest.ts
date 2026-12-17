import type { ChannelManifest } from "@workanything/ade-sdk";
import { controls, inputs, type Control } from "./light";

export const channels = {
  version: 1,
  inputs: Object.fromEntries(inputs.map((key) => [key, "number"])) as Record<
    Control,
    "number"
  >,
  controls,
  outputs: { fps: "number" },
} as const satisfies ChannelManifest;

export const manifest = {
  id: "org.workanything.harbor",
  title: "천문항 II",
  description: "전망대와 다리에서 항구의 빛과 날씨를 조절합니다.",
  keywords: ["Three.js", "레벨 조명", "항구"],
  packageVersion: "1.0.0",
  schemaVersion: 1,
  permissions: ["document.read"],
  channels,
  fields: [{ key: "view", type: "string", label: "시작 시점", required: true }],
  defaults: { view: "overlook" },
  dataSchema: {
    type: "object",
    properties: {
      view: {
        type: "string",
        enum: ["overlook", "bridge", "bay", "orrery", "aerial", "lighthouse"],
      },
    },
    required: ["view"],
    additionalProperties: false,
  },
} as const;
export const instructions =
  "드래그로 시선 이동, 휠로 확대, WASD 이동, Q와 E 하강·상승, 1~6 시점, P 자동 비행, R 처음으로";
