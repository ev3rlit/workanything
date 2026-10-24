// Trusted media adapter only. Product controls, comment writes and permissions are Rust.
const state = {kind:config.kind,page:1,pages:0,time:0,duration:0,paused:true,ready:false,ready_state:0,error:""};
const send = () => window.ipc.postMessage(JSON.stringify({nonce:config.nonce,state}));
const stage=document.getElementById("stage");
let closed=false;
if(config.kind==="pdf") {
  const canvas=document.createElement("canvas");canvas.setAttribute("role","img");stage.append(canvas);
  let pdf,renderTask,sequence=0;
  const render=async page=>{
    if(!pdf||closed)return;
    const current=++sequence;
    renderTask?.cancel();
    try {
      const entry=await pdf.getPage(Math.max(1,Math.min(pdf.numPages,page)));
      if(current!==sequence||closed)return;
      const base=entry.getViewport({scale:1}), scale=Math.min(2,4096/base.width,4096/base.height,Math.sqrt(8000000/(base.width*base.height)));
      const viewport=entry.getViewport({scale});canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      renderTask=entry.render({canvasContext:canvas.getContext("2d"),viewport,annotationMode:0});await renderTask.promise;
      if(current!==sequence||closed)return;
      state.page=entry.pageNumber;state.ready=true;state.ready_state=2;state.error="";canvas.setAttribute("aria-label",`PDF ${state.page} / ${state.pages}`);send();
    }catch(error){if(current===sequence&&!closed&&error?.name!=="RenderingCancelledException"){state.error="PDF_RENDER_ERROR";send();}}
  };
  window.__waMediaCommand=command=>{if(command.action==="page")void render(command.page);else if(command.action==="state")send();};
  try {
    const pdfjs=await import("/engine/legacy/build/pdf.min.mjs");
    globalThis.pdfjsWorker=await import("/engine/legacy/build/pdf.worker.min.mjs");
    const data=new Uint8Array(await(await fetch("/media")).arrayBuffer());
    const loading=pdfjs.getDocument({data,cMapUrl:new URL("/engine/cmaps/",location.href).href,cMapPacked:true,standardFontDataUrl:new URL("/engine/standard_fonts/",location.href).href,wasmUrl:new URL("/engine/wasm/",location.href).href,useWorkerFetch:false,enableXfa:false,isEvalSupported:false,maxImageSize:16000000,disableAutoFetch:true,disableStream:true,verbosity:0});
    pdf=await loading.promise;if(closed){await pdf.destroy();}else if(pdf.numPages>10000){state.error="PDF_LOAD_ERROR";send();await pdf.destroy();}else{state.pages=pdf.numPages;await render(1);}
    addEventListener("pagehide",()=>{closed=true;renderTask?.cancel();void loading.destroy();},{once:true});
  }catch(error){state.error=error?.name==="PasswordException"?"PDF_PASSWORD_REQUIRED":"PDF_LOAD_ERROR";send();}
} else {
  const media=document.createElement(config.kind);media.controls=true;media.preload="metadata";stage.append(media);
  let mediaUrl;
  let lastSent=0;
  const update=(force=false)=>{const now=performance.now();if(!force&&now-lastSent<150)return;lastSent=now;state.time=Number.isFinite(media.currentTime)?Math.min(604800,media.currentTime):0;state.duration=Number.isFinite(media.duration)?Math.min(604800,media.duration):0;state.paused=media.paused;state.ready=media.readyState>0;state.ready_state=media.readyState;send();};
  for(const event of ["loadedmetadata","loadeddata","canplay","durationchange","seeked","play","pause","ended"])media.addEventListener(event,()=>update(true));
  media.addEventListener("timeupdate",()=>update());media.addEventListener("error",()=>{state.error="MEDIA_ERROR";update(true);});
  window.__waMediaCommand=command=>{if(command.action==="seek"&&Number.isFinite(command.time))media.currentTime=Math.max(0,Math.min(media.duration||command.time,command.time));else if(command.action==="pause")media.pause();else if(command.action==="state")update(true);else if(command.action==="play")media.play().catch(()=>{state.error="PLAY_BLOCKED";update(true);});};
  addEventListener("pagehide",()=>{closed=true;media.pause();media.removeAttribute("src");media.load();if(mediaUrl)URL.revokeObjectURL(mediaUrl);},{once:true});
  // WebKit/GStreamer does not accept an application-defined URI as a media
  // source. Bytes already live in the bounded native memory handler; a Blob
  // gives the decoder its supported local source without auth or a listener.
  try{const response=await fetch("/media");if(!response.ok)throw new Error("MEDIA_LOAD");const blob=await response.blob();if(!closed){mediaUrl=URL.createObjectURL(blob);media.src=mediaUrl;}}catch{state.error="MEDIA_ERROR";update(true);}
}
