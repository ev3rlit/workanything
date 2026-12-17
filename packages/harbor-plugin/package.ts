import { defineObject } from "@workanything/ade-sdk/object";
import { manifest, instructions } from "./manifest";

export function createPackage(script: string, notice: string) {
  return defineObject({
    ...manifest,
    html: `<style>
      html,body{margin:0;overflow:hidden;background:#101829;color:white;font:14px system-ui}
      img,canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;touch-action:none}
      canvas{opacity:0;outline-offset:-3px;cursor:grab}canvas[data-live]{opacity:1}canvas:active{cursor:grabbing}
      output{position:absolute;inset:auto 8px 8px;text-align:center;background:#101829cc;padding:6px}
    </style>
    <img alt=""><canvas tabindex="0" aria-label="${manifest.title}" aria-description="${instructions}"></canvas>
    <output hidden>정지 화면 · WebGL 2와 그래픽 가속을 확인한 뒤 다시 열어 주세요.</output>
    <script>/*! ${notice} */
    ${script.replace(/<\/script/gi, "<\\/script")}</script>`,
  });
}
