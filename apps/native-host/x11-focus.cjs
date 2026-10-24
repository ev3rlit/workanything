// Bounded readiness policy over the existing xdotool API, never an input retry.
const { setTimeout: sleep } = require("node:timers/promises");
const { fail } = require("./policy.cjs");
function missingActiveProperty(error) {
  return (
    error?.code === 1 &&
    typeof error.stderr === "string" &&
    error.stderr.includes("XGetWindowProperty[_NET_ACTIVE_WINDOW] failed")
  );
}
async function requireActiveWindow({
  expected,
  read,
  check,
  now = () => performance.now(),
  pause = sleep,
  budget = {},
}) {
  for (;;) {
    await check();
    const remaining =
      budget.deadline === undefined ? 400 : budget.deadline - now();
    if (remaining <= 0)
      fail(
        "NATIVE_FOCUS",
        "활성 창 확인 시간이 지났습니다. 입력은 보내지 않았습니다",
      );
    const active = await read(Math.max(1, Math.ceil(remaining)));
    if (active === expected) return;
    if (active !== null)
      fail(
        "NATIVE_FOCUS",
        "다른 창으로 초점이 바뀌었습니다. 입력은 보내지 않았습니다",
      );
    budget.deadline ??= now() + 400;
    if (now() >= budget.deadline)
      fail(
        "NATIVE_FOCUS",
        "활성 창 속성을 확인하지 못했습니다. 입력은 보내지 않았습니다",
      );
    await pause(Math.min(25, Math.max(1, budget.deadline - now())));
  }
}
module.exports = { missingActiveProperty, requireActiveWindow };
