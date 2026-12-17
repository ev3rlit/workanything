import settings from "./settings.json";

// The final pass works in linear RGB. Edit these values or replace the
// function to give this copy of the harbor its own colour treatment.
export function colorGrade() {
  const { exposure, saturation, bloom, tint } = settings;
  const number = (value: number) => {
    if (!Number.isFinite(value) || value < 0 || value > 10)
      throw Error("settings.json · 색상 값은 0~10 사이의 숫자여야 합니다.");
    return value.toFixed(6);
  };
  if (!Array.isArray(tint) || tint.length !== 3)
    throw Error("settings.json · tint에 빨강, 초록, 파랑 세 값을 입력하세요.");
  return {
    exposure: number(exposure),
    saturation: number(saturation),
    bloom: number(bloom),
    tint: "vec3(" + tint.map(number).join(", ") + ")",
  };
}
