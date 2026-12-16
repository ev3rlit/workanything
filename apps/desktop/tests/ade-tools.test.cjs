const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { localTools } = require("../ade-tools.cjs");
const request = {
  namespace: "workanything.lean.v1",
  id: randomUUID(),
  domain: "Int",
  claim: "x=x",
  tactic: "rfl",
};
test("device execution checks opt-in, input, picker and native confirmation, and rejects stale grants", async () => {
  let approved = false,
    opened = 0,
    confirmed = 0,
    accept = false;
  const dialog = {
    showOpenDialog: async () => {
      opened++;
      return { canceled: !accept, filePaths: [path.resolve("bin/lean")] };
    },
    showMessageBox: async () => {
      confirmed++;
      return { response: 0 };
    },
  };
  const t = localTools({
    enabled: () => approved,
    dialog,
    window: () => null,
    cli: () => {
      throw Error("no launch allowed");
    },
  });
  await assert.rejects(t.prove(request), /승인/);
  approved = true;
  await assert.rejects(t.prove({ ...request, claim: "x=x\n#eval 0" }), /조건/);
  assert.equal(opened, 0);
  assert.equal((await t.prove(request)).cancelled, true);
  accept = true;
  assert.equal((await t.prove(request)).cancelled, true);
  assert.equal(opened, 2);
  assert.equal(confirmed, 1);
  dialog.showMessageBox = async () => {
    t.revoke();
    return { response: 1 };
  };
  await assert.rejects(t.prove(request), /해제/);
  dialog.showOpenDialog = async () => ({
    canceled: false,
    filePaths: [path.resolve("untrusted.sh")],
  });
  await assert.rejects(t.prove(request), /lean 실행 파일/);
});
