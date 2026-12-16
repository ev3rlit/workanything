import { ChannelError, type ChannelManifest } from "@workanything/ade-sdk";
import type { DocumentSession } from "../../document";
import { htmlRunSnapshot } from "../../htmlPreview";
import { rendererBridge } from "../channels/rendererBridge";
import { channelClient } from "../channels/rendererClient";
import { current } from "../model";

const scope = "workanything.ade-html.v1";
export function htmlClient(nonce: string) {
  return `;(function(){
    const pair=new MessageChannel(), transport=pair.port1, pending=new Map();
    let seq=0;
    const report=error=>console.error(error);
    function send(method,data){
      if(pending.size>=32)return Promise.reject(Error("RATE_LIMIT"));
      const ticket=++seq;
      return new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>{pending.delete(ticket);reject(Error("TIMEOUT"));},5500);
        pending.set(ticket,{resolve,reject,timeout});
        try{transport.postMessage({ticket,method,...data});}
        catch(e){pending.delete(ticket);clearTimeout(timeout);reject(e);}
      });
    }
    ${channelClient}
    transport.onmessage=({data})=>{
      if(data.method)return void acceptChannel(data).catch(report);
      const job=pending.get(data.ticket);
      if(!job)return;
      pending.delete(data.ticket);clearTimeout(job.timeout);
      if(data.error)job.reject(Error(data.error));else job.resolve(data.result);
    };
    Object.defineProperty(globalThis,"workAnything",{value:Object.freeze({apiVersion:1,channels})});
    parent.postMessage({scope:${JSON.stringify(scope)},nonce:${JSON.stringify(nonce)}},"*",[pair.port2]);
  })();`;
}

/** The child transfers a private port before user scripts run. Never send data to
 * a WindowProxy that could have navigated elsewhere since the last approval. */
export function attachHtml(
  session: DocumentSession,
  id: string,
  frame: HTMLIFrameElement,
  source: string,
  nonce: string,
  manifest: ChannelManifest,
  report: (message: string) => void,
) {
  let channel: MessagePort | undefined,
    bridge: ReturnType<typeof rendererBridge> | undefined;
  let closed = false;
  function live() {
    const run = htmlRunSnapshot(session, id);
    if (
      closed ||
      !frame.isConnected ||
      run.nonce !== nonce ||
      run.source !== source ||
      run.previewOnly ||
      run.error ||
      session.viewOnly ||
      !session.editable
    )
      return false;
    try {
      const item = current(session, id);
      return item.kind === "html" && item.text === source && !item.data.locked;
    } catch {
      return false;
    }
  }
  function close() {
    if (closed) return;
    closed = true;
    window.removeEventListener("message", hello);
    channel?.close();
    bridge?.dispose();
  }
  let since = performance.now(),
    count = 0;
  async function receive({ data }: MessageEvent) {
    if (!live()) {
      close();
      return;
    }
    if (performance.now() - since >= 1000) {
      count = 0;
      since = performance.now();
    }
    if (++count > 64) {
      close();
      report(
        "채널 전송이 너무 잦습니다. 초당 64회 이하로 줄이고 다시 실행하세요.",
      );
      return;
    }
    if (!data || typeof data !== "object" || !Number.isSafeInteger(data.ticket))
      return;
    const ticket = data.ticket;
    try {
      if (new TextEncoder().encode(JSON.stringify(data)).length > 66048)
        throw new ChannelError("BAD_VALUE");
      const result = await bridge!.receive(data);
      if (live()) channel?.postMessage({ ticket, result });
    } catch (error) {
      if (live())
        channel?.postMessage({
          ticket,
          error: error instanceof ChannelError ? error.code : "BAD_VALUE",
        });
    }
  }
  function hello(event: MessageEvent) {
    if (
      event.source !== frame.contentWindow ||
      event.origin !== "null" ||
      event.data?.scope !== scope ||
      event.data.nonce !== nonce ||
      event.ports.length !== 1 ||
      channel ||
      !live()
    )
      return;
    channel = event.ports[0];
    try {
      bridge = rendererBridge(
        session,
        id,
        {
          id: "html",
          packageVersion: nonce,
          permissions: ["document.read", "document.write"],
          channels: manifest,
        },
        (message) => {
          if (live()) channel?.postMessage(message);
        },
        () => !live(),
      );
      channel.onmessage = receive;
      bridge.ready();
    } catch {
      close();
      report("채널을 시작할 수 없습니다. 실행 권한과 연결을 확인하세요.");
    }
  }
  window.addEventListener("message", hello);
  return close;
}
