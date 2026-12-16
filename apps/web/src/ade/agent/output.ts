import type { CanvasObject, DocumentSession } from "../../document";
import { ade, canonical, sha256 } from "../model";
import {
  fingerprint,
  outdated,
  referenceIndex,
  sourceVersions,
} from "../versions";
import { runs } from "./run";

// Pin a reviewed result to the original receipt while another tool uses it.
// Additional runs by the same agent are independent and don't invalidate it.
export async function approvedResult(
  session: DocumentSession,
  proposal: CanvasObject,
  fresh = true,
) {
  const data = ade(proposal);
  const digest = await sha256(proposal.text);
  const fingerprintAtStart = fingerprint(proposal);
  const check = () => {
    const index = referenceIndex(session.snapshot().objects);
    const current = index.get(proposal.id);
    const agent = index.get(String(data?.sourceId));
    const run = runs(ade(agent))[String(data?.runId)];
    if (
      !current ||
      fingerprint(current) !== fingerprintAtStart ||
      !agent ||
      data?.tool !== "record" ||
      data.status !== "complete" ||
      run?.agent !== agent.id ||
      run.id !== data.runId ||
      run.canvas !== session.canvasId ||
      run.output !== proposal.id ||
      run.state !== "complete" ||
      run.outputHash !== digest ||
      canonical(run.inputs) !== canonical(data.inputs)
    )
      throw Error("수신한 응답이 변경되었거나 원본에 접근할 수 없습니다.");
    return {
      id: proposal.id,
      agent: agent.id,
      actor: run.actor,
      run: run.id,
      requestHash: run.hash,
      outputHash: digest,
    };
  };
  const receipt = check();
  if (
    fresh &&
    (await outdated(session.snapshot().objects, sourceVersions(proposal)))
      .length
  )
    throw Error("제안에 사용한 원본이 바뀌었습니다. 새 버전으로 요청하세요.");
  check();
  return { receipt, check };
}
