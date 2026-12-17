import type { CanvasObject } from "../../document";
import { sourceFor } from "./binding";
import { variants } from "./experiment";
import { stats } from "./garden";
import { errorText } from "../model";

// Show the actual proposed edits before any run. This path only reads the
// current table; compiling a game or recording results requires an explicit run.
export default function TrialInputs({
  game,
  objects,
}: {
  game?: CanvasObject;
  objects: CanvasObject[];
}) {
  try {
    const base = sourceFor(objects, game).binding.balance;
    return (
      <dl className="trial-inputs" aria-label="기본 비교 조건">
        {variants(base).map((arm) => {
          const changed = stats.filter(
            (key) => base.keeper[key] !== arm.balance.keeper[key],
          );
          return (
            <div key={arm.label}>
              <dt>{arm.label}</dt>
              <dd>
                {changed.map((key) => (
                  <span key={key}>
                    {key.toUpperCase()} {base.keeper[key]} →{" "}
                    <b>{arm.balance.keeper[key]}</b>
                  </span>
                ))}
              </dd>
            </div>
          );
        })}
      </dl>
    );
  } catch (error) {
    return <p role="alert">{errorText(error)}</p>;
  }
}
