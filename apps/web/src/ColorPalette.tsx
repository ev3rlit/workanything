import { useEffect, useLayoutEffect, useRef } from "react";
import { Check } from "lucide-react";
import { SELECTION_COLORS } from "./selectionTools";
import "./color-palette.css";

export default function ColorPalette({
  value,
  labelPrefix = "",
  onSelect,
}: {
  value?: string;
  labelPrefix?: string;
  onSelect: (color: string, custom?: boolean) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const customSelection = useRef(onSelect);
  useLayoutEffect(() => {
    customSelection.current = onSelect;
  }, [onSelect]);
  const color = value?.toLowerCase();
  const isCustom = Boolean(
    color && !SELECTION_COLORS.some((item) => item.color === color),
  );
  useLayoutEffect(() => {
    if (picker.current)
      picker.current.value =
        color && /^#[0-9a-f]{6}$/.test(color)
          ? color
          : SELECTION_COLORS[0].color;
  }, [color]);
  useEffect(() => {
    const input = picker.current;
    if (!input) return;
    // React onChange also handles native input previews. Commit only the
    // picker's change event so a color choice remains one undo operation.
    const commit = () => customSelection.current(input.value, true);
    input.addEventListener("change", commit);
    return () => input.removeEventListener("change", commit);
  }, []);
  return (
    <div
      className="color-palette"
      role="group"
      aria-label={`${labelPrefix}색상 선택${value ? "" : " · 여러 색"}`}
    >
      {SELECTION_COLORS.map(({ color: swatch, name }) => (
        <button
          key={swatch}
          type="button"
          className="color-palette-option"
          aria-label={`${labelPrefix}${name} 색상`}
          title={name}
          aria-pressed={color === swatch}
          onClick={() => onSelect(swatch)}
        >
          <span
            className="color-palette-swatch"
            style={{ backgroundColor: swatch }}
            aria-hidden="true"
          >
            {color === swatch ? <Check size={15} strokeWidth={2.5} /> : null}
          </span>
        </button>
      ))}
      <label
        className="color-palette-custom"
        title="직접 색상 지정"
        data-selected={isCustom}
      >
        <span
          className="color-palette-swatch color-palette-rainbow"
          aria-hidden="true"
        >
          {isCustom ? <Check size={15} strokeWidth={2.5} /> : null}
        </span>
        <input
          ref={picker}
          type="color"
          aria-label={`${labelPrefix}직접 색상 지정`}
          defaultValue={color ?? SELECTION_COLORS[0].color}
        />
      </label>
    </div>
  );
}
