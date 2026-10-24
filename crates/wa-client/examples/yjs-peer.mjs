// Verification-only peer. The product's native client has no Node dependency.
import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import readline from "node:readline";

const input = readline.createInterface({ input: process.stdin });
let config;
for await (const line of input) { config = JSON.parse(line); break; }
const doc = new Y.Doc();
const awareness = new Awareness(doc);
const remote = {};
let mutated = false;
let request;
let acknowledged = false;
let seenNativeCursor = false;
function finish() {
  if (!acknowledged || !seenNativeCursor) return;
  console.log(JSON.stringify({ ok: true, text: doc.getMap("objects").get("body").get("text").toString(), nativeRelativeCursor: true }));
  clearTimeout(timeout); awareness.destroy(); socket.close();
}
const url = new URL(`api/canvases/${config.canvas}/ws`, config.endpoint);
url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
const socket = new WebSocket(url);
const timeout = setTimeout(() => { console.error("Yjs verification timeout"); process.exit(1); }, 15000);
doc.on("update", (bytes, origin) => {
  if (origin === remote) return;
  request = crypto.randomUUID();
  socket.send(JSON.stringify({ type: "update", idempotencyKey: request, update: Buffer.from(bytes).toString("base64") }));
});
socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "auth", token: config.token })));
socket.addEventListener("message", ({ data }) => {
  const value = JSON.parse(data);
  if (value.type === "sync") {
    Y.applyUpdate(doc, Buffer.from(value.state, "base64"), remote);
    const item = doc.getMap("objects").get("body");
    if (!(item instanceof Y.Map) || !(item.get("text") instanceof Y.Text)) throw Error("native document is not Yjs map/text");
    if (!item.get("text").toString().includes("재시작")) throw Error("native edit missing in Yjs document");
    doc.transact(() => item.get("text").insert(0, "Yjs🙂한글"));
    awareness.setLocalState({ user: { name: "Yjs compatibility peer", color: "#00aa00" }, cursor: {
      anchor: Y.createRelativePositionFromTypeIndex(item.get("text"), 0),
      head: Y.createRelativePositionFromTypeIndex(item.get("text"), 3),
    }});
    socket.send(JSON.stringify({ type: "presence", awareness: Buffer.from(encodeAwarenessUpdate(awareness, [doc.clientID])).toString("base64") }));
    mutated = true;
  } else if (value.type === "update") {
    Y.applyUpdate(doc, Buffer.from(value.update, "base64"), remote);
    socket.send(JSON.stringify({ type: "presence", appliedRevision: value.revision }));
  } else if (value.type === "ack" && value.requestId === request && mutated) {
    acknowledged = true; finish();
  } else if (value.type === "presence" && value.awareness) {
    applyAwarenessUpdate(awareness, Buffer.from(value.awareness,"base64"), remote);
    awareness.getStates().forEach((state, id) => {
      if (id===doc.clientID || !state.cursor) return;
      const anchor = Y.createAbsolutePositionFromRelativePosition(state.cursor.anchor, doc);
      const head = Y.createAbsolutePositionFromRelativePosition(state.cursor.head, doc);
      const body=doc.getMap("objects").get("body").get("text");
      if (anchor?.type===body && head?.type===body && anchor.index===body.length && head.index===body.length) seenNativeCursor = true;
    });
    finish();
  } else if (value.type === "error") { console.error(value.code); process.exit(1); }
});
