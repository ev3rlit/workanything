// Device paths stay here. The renderer can submit a proposition, never a
// process, argv, environment, path, working directory or Lean source file.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const exec = promisify(execFile);
function localTools({ dialog, window, cli, enabled }) {
  let running, leanPath;
  function revoke() {
    leanPath = undefined;
    running?.abort();
  }
  async function prove(request) {
    if (running) throw Error("다른 검사 완료 후 다시 시도하세요.");
    if (!enabled())
      throw Error("연결 설정에서 내 기기의 개인 실행을 승인하세요.");
    const { id, namespace, claim, domain, tactic } = request ?? {};
    if (
      namespace !== "workanything.lean.v1" ||
      typeof id !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(id) ||
      typeof claim !== "string" ||
      !claim.length ||
      Buffer.byteLength(claim) > 500 ||
      /[^0-9x +*^()=<>≤≥≠∧∨-]/u.test(claim) ||
      !["Int", "Nat"].includes(domain) ||
      !["grind", "omega", "simp", "rfl", "sorry"].includes(tactic)
    )
      throw Error("형식 증명 조건이 올바르지 않습니다.");
    const controller = new AbortController();
    running = controller;
    function check() {
      if (!enabled() || controller.signal.aborted)
        throw Error("기기 실행 승인이 해제되었습니다.");
    }
    try {
      let file = leanPath;
      if (!file) {
        const choice = await dialog.showOpenDialog(window(), {
          title: "Lean 4 실행 파일 선택",
          properties: ["openFile"],
        });
        check();
        if (choice.canceled || !choice.filePaths[0]) return { cancelled: true };
        file = choice.filePaths[0];
        if (
          !path.isAbsolute(file) ||
          !["lean", "lean.exe"].includes(path.basename(file).toLowerCase())
        )
          throw Error("이 기기에 설치된 lean 실행 파일을 선택하세요.");
      }
      const confirm = await dialog.showMessageBox(window(), {
        type: "question",
        message: "이 기기에서 명제를 검사할까요?",
        detail:
          "x : " + domain + "\n" + claim + "\nby " + tactic + "\n\n" + file,
        buttons: ["취소", "Lean 실행"],
        defaultId: 0,
        cancelId: 0,
      });
      check();
      if (confirm.response !== 1) return { cancelled: true };
      const dir = await mkdtemp(path.join(tmpdir(), "wa-proof-"));
      try {
        const packet = path.join(dir, "input.json");
        await writeFile(
          packet,
          JSON.stringify({ namespace, id, claim, domain, tactic }),
          { mode: 0o600, flag: "wx" },
        );
        check();
        const result = await exec(
          cli(),
          [
            "--timeout",
            "20",
            "ade",
            "prove",
            "--request",
            packet,
            "--lean",
            file,
          ],
          {
            cwd: dir,
            signal: controller.signal,
            timeout: 24000,
            maxBuffer: 1100000,
            windowsHide: true,
            env: {
              WA_CONFIG_HOME: dir,
              ...(process.platform === "win32"
                ? { SYSTEMROOT: process.env.SYSTEMROOT }
                : {}),
            },
          },
        );
        check();
        const data = JSON.parse(result.stdout);
        if (
          data.ok !== true ||
          data.result?.namespace !== "workanything.lean.result.v1"
        )
          throw Error();
        leanPath = file;
        return data.result;
      } catch {
        leanPath = undefined;
        check();
        throw Error("Lean 4 설치와 실행 제한을 확인하세요.");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    } finally {
      running = undefined;
    }
  }
  return { revoke, prove };
}
module.exports = { localTools };
