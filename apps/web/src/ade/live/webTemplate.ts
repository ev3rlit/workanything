import { manifestPorts } from "@workanything/ade-sdk";
import { channelScript } from "@workanything/ade-sdk/object";
import { allowHtmlTemplateStart, createHtmlObject } from "../../htmlPreview";
import { block } from "../model";
import { cable } from "../channels/contracts";
import { arrangeExample } from "../channels/starter";

const manifest = {
  version: 1,
  inputs: { radius: "number", resize: "setNumber" },
  outputs: { area: "number" },
} as const;
export const example = `<!--wa:react-->
${channelScript(manifest)}
<style>
  html,body,#root { margin:0; width:100%; height:100%; overflow:hidden }
  body { background:#fbfcff; color:#2559d6 }
  svg { display:block; width:100%; height:100%; outline:none; touch-action:none; user-select:none }
  svg:focus-visible { outline:2px solid currentColor; outline-offset:-3px }
  [role=slider] { cursor:ew-resize }
  [role=slider]:active .knob { fill:currentColor }
</style>
<div id="root"></div>
<script>
const { createElement:h, useEffect, useLayoutEffect, useState, useRef, useSyncExternalStore } = React;
const api = window.workAnything?.channels;
const media = matchMedia("(prefers-reduced-motion: reduce)");
const motion = api?.motion ?? {
  getSnapshot: () => media.matches,
  subscribe(fn) {
    media.addEventListener("change", fn);
    return () => media.removeEventListener("change", fn);
  }
};
function Disc() {
  // The unconnected preview is never a sample from the input.
  const [radius, update] = useState(null);
  const [invalid, markInvalid] = useState(false);
  const [message, show] = useState("");
  const drag = useRef(null);
  const [preview, draw] = useState(null);
  const current = radius ?? 52;
  const visible = preview ?? current;
  const cancel = () => {
    if (drag.current === null) return;
    drag.current = null;
    draw(null);
  };
  const disc = useRef();
  const previous = useRef({r:visible, at:-Infinity});
  const sent = useRef(-Infinity);
  const reduced = useSyncExternalStore(motion.subscribe, motion.getSnapshot);
  useEffect(() => api?.subscribe("radius", e => {
    const value = e.packet?.value;
    const valid = value >= 10 && value <= 100;
    if (!valid) cancel();
    update(valid ? value : null);
    markInvalid(!valid && !!e.packet);
    show(!valid && e.packet ? "반지름 범위는 10~100입니다." : "");
  }), []);
  useEffect(() => {
    if (!api) return;
    if (radius === null) {
      api.clear("area").catch(() => show("넓이 연결을 확인하세요."));
      return;
    }
    // Keep the last value during a fast drag, including on high refresh displays.
    const publish = () => {
      sent.current = performance.now();
      api.publish("area", Math.round(Math.PI * radius ** 2)).catch(() => show("넓이 연결을 확인하세요."));
    };
    const wait = sent.current + 25 - performance.now();
    if (wait <= 0) return publish();
    const timer = setTimeout(publish, wait);
    return () => clearTimeout(timer);
  }, [radius]);
  useLayoutEffect(() => {
    const node = disc.current;
    const { r, at } = previous.current;
    node.dataset.radius = visible;
    if (visible === r) return;
    const now = performance.now();
    previous.current = {r:visible, at:now};
    // Continuous input tracks the thumb directly. Only ease isolated jumps.
    if (preview !== null || reduced || now-at<85 || Math.abs(visible-r)<3) return;
    const scale = r / visible;
    const change = node.animate([
      {transform:"scale(" + scale + ")"},
      {transform:"scale(" + (1 + (1 - scale) * .035) + ")",offset:.75},
      {transform:"scale(1)"}
    ], {duration:280, easing:"cubic-bezier(.23,.8,.3,1)"});
    return () => change.cancel();
  }, [visible,preview,reduced]);
  const distance = e => {
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(e.currentTarget.getScreenCTM().inverse());
    return Math.min(100, Math.max(10, Math.round(Math.hypot(p.x,p.y))));
  };
  const resize = async raw => {
    const next = Math.min(100, Math.max(10, Math.round(raw)));
    if (!api) return update(next);
    try { update(await api.request("resize", next)); markInvalid(false); show(""); }
    catch { show("변경 연결을 확인하세요."); }
  };
  return h("svg", {
    viewBox:"-160 -118 320 236", role:"slider", tabIndex:0, "aria-label":"원의 반지름",
    "aria-valuemin":10,"aria-valuemax":100,"aria-valuenow":visible,
    "aria-invalid":invalid && preview === null,
    "aria-valuetext":invalid && preview === null ? message : undefined,
    onKeyDown:e=>{
      if (e.key === "Escape") return cancel();
      if (drag.current !== null || e.altKey || e.ctrlKey || e.metaKey) return;
      const step = e.shiftKey ? 10 : 1;
      const keys = { Home:10, End:100, ArrowUp:current+step, ArrowRight:current+step,
        ArrowDown:current-step, ArrowLeft:current-step };
      if (!Object.hasOwn(keys,e.key)) return;
      e.preventDefault();
      resize(keys[e.key]);
    },
    onPointerDown:e=>{
      if (!e.isPrimary || e.button !== 0 || drag.current !== null) return;
      e.currentTarget.focus();
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current=e.pointerId;
    },
    onPointerMove:e=>{ if (drag.current === e.pointerId) draw(distance(e)); },
    onPointerCancel:e=>{ if (drag.current === e.pointerId) cancel(); },
    onLostPointerCapture:e=>{ if (drag.current === e.pointerId) cancel(); },
    onBlur:cancel,
    onPointerUp:e=>{
      if (drag.current !== e.pointerId) return;
      drag.current=null;
      void resize(distance(e)).finally(()=>draw(null));
    }
  },
    h("defs",{}, h("linearGradient",{id:"ink",x1:0,y1:0,x2:1,y2:1},
      h("stop",{stopColor:"#83d5f4"}), h("stop",{offset:1,stopColor:"#2753ce"}))),
    ...[25,50,75,100].map(r=>h("circle",{key:r,r,stroke:"#d0dbee",strokeWidth:.55,strokeDasharray:"1 3",fill:"none"})),
    h("g",{ref:disc,visibility:invalid && preview === null ? "hidden" : "visible"},
      h("circle",{r:visible,fill:"url(#ink)",fillOpacity:.88}),
      h("path",{d:"M0 0H"+visible,stroke:"#fff",strokeWidth:1}),
      h("circle",{r:1.8,fill:"white"}),
      h("circle",{className:"knob",cx:visible,r:4,fill:"white",stroke:"currentColor",strokeWidth:1.5})),
    message && h("text",{x:0,y:113,fontSize:11,textAnchor:"middle",role:"alert",fill:"#b42318"},message)
  );
}
ReactDOM.createRoot(document.getElementById("root")).render(h(Disc));
</script>`;

export function webProject(viewport?: { width: number; height: number }) {
  const input = block(
    "parameter",
    76,
    226,
    1,
    { min: 10, max: 100, step: 1, value: 68 },
    "반지름",
  );
  const view = createHtmlObject(example, "원 · React");
  Object.assign(view, { x: 412, y: 138, width: 400, height: 320, z: 2 });
  const result = block("metric", 900, 190, 3, {}, "넓이");
  Object.assign(result, { width: 290, height: 212 });
  const schema = manifestPorts(manifest);
  arrangeExample(input, view, result, viewport);
  allowHtmlTemplateStart(view);
  return [
    input,
    view,
    result,
    cable(input, view, "value", "radius", undefined, schema),
    cable(input, view, "set", "resize", undefined, schema),
    cable(view, result, "area", "value", schema),
  ];
}
