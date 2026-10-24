import type { UiAction, UiScreen } from "./progressiveUi";

export type MockInputs = Record<string, Record<string, unknown>>;
const fields = new Set(["Input", "Textarea", "Select", "Checkbox"]);

/** Keep explicit state actions newer than prior user input, resolving name aliases to stable IDs. */
export function updateMockInputs(
  inputs: MockInputs,
  screens: readonly UiScreen[],
  action: UiAction,
): MockInputs {
  if (action.type === "resetFlow") return {};
  if (action.type !== "setMockState") return inputs;
  let next = inputs;
  for (const screen of screens) {
    let values = inputs[screen.screenId];
    for (const [id, element] of Object.entries(screen.ui.elements)) {
      if (
        !fields.has(element.type) ||
        (id !== action.key && element.props.name !== action.key) ||
        (values && Object.hasOwn(values, id) && values[id] === action.value)
      )
        continue;
      if (next === inputs) next = { ...inputs };
      if (!values || values === inputs[screen.screenId]) values = { ...values };
      values[id] = action.value;
      next[screen.screenId] = values;
    }
  }
  return next;
}
