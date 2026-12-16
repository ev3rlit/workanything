import {
  defineObject,
  type RendererApi,
  type FieldsData,
} from "@workanything/ade-sdk/object";
export const ports = {
  version: 1,
  inputs: { reading: "number", apply: "setNumber", confirmed: "pulse" },
  controls: {
    reading: {
      title: "입력값",
      unit: "Hz",
      min: 0,
      max: 1000,
      step: 0.25,
      value: 1.25,
    },
  },
  outputs: { scaled: "number", scale: "setNumber" },
} as const;
const fields = [
  { key: "factor", type: "number", label: "배율", required: true },
] as const;
export type MeterApi = RendererApi<FieldsData<typeof fields>, typeof ports>;
export const create = (script: string) =>
  defineObject({
    id: "example.meter",
    title: "배율",
    packageVersion: "1.0.0",
    schemaVersion: 1,
    permissions: ["document.read", "document.write"],
    channels: ports,
    fields,
    defaults: { factor: 2 },
    dataSchema: {
      type: "object",
      properties: { factor: { type: "number", minimum: 0.1, maximum: 10 } },
      required: ["factor"],
      additionalProperties: false,
    },
    html: `<style>
    body{display:grid;place-content:center;gap:12px;margin:0;height:100dvh;font:14px system-ui;color:#202631;text-align:center}
    b{font-size:26px;font-weight:550;letter-spacing:-.04em;color:#2559d6}output{font-variant-numeric:tabular-nums;font-size:32px}input{font:inherit;width:64px;color:#2559d6;text-align:center;border:1px solid #e1e5eb;border-radius:7px;padding:5px}
    button{border:none;border-radius:7px;background:#f1f5ff;color:#2559d6;font:inherit;cursor:pointer;padding:6px}
    small:empty{display:none}
  </style><b aria-label="배율 미리보기"></b><output hidden aria-label="환산값">—</output><label hidden>× <input aria-label="배율" type="number" step="0.1" min="0.1" max="10"></label>
  <button hidden>입력에 적용</button><small role="alert"></small><script type="module">${script.replace(/<\/script/gi, "<\\/script")}</script>`,
  });
