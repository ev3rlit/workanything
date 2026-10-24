// Trusted disposable OS-window fixture. No renderer preload and no remote page.
const {
  app,
  BrowserWindow,
  desktopCapturer,
  systemPreferences,
} = require("electron");
const { writeFile, mkdir, readFile } = require("node:fs/promises");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { createServer } = require("node:http");
const output = process.env.WA_NATIVE_CAPTURE_OUTPUT;
if (!output || !path.isAbsolute(output))
  throw new Error("private output directory required");
app.setPath("userData", path.join(output, "profile"));
app.enableSandbox();
const report = {
  schemaVersion: 1,
  platform: process.platform,
  arch: process.arch,
  startedAt: new Date().toISOString(),
  status: "running",
  phase: "startup",
  deadlines: {
    operationMs: 25000,
    hardProcessMs: 35000,
    note: "The outer hard deadline leaves 10 seconds for startup diagnostics, report flush and process cleanup.",
  },
  limits: [
    "Only a disposable window created by this probe may be captured; no other window pixels or titles are saved.",
    "No screen recording permission prompt or OS accessibility input is requested.",
    "Electron capturePage/CDP input are not counted as native OS capture/input control.",
  ],
};
let window,
  fixtureServer,
  completed = false;
async function finish() {
  if (completed) return;
  completed = true;
  report.finishedAt = new Date().toISOString();
  await mkdir(output, { recursive: true });
  await writeFile(
    path.join(output, "native-capture.json"),
    JSON.stringify(report, null, 2) + "\n",
    { flag: "wx" },
  );
  window?.destroy();
  fixtureServer?.close();
  app.exit(0);
}
const deadline = setTimeout(() => {
  report.status = "blocked";
  report.reason = `Native capture probe exceeded its 25-second deadline in phase ${report.phase}`;
  void finish();
}, 25000);
app
  .whenReady()
  .then(async () => {
    try {
      report.screenPermission =
        process.platform === "darwin"
          ? systemPreferences.getMediaAccessStatus("screen")
          : "platform-not-executed";
      if (
        process.platform !== "darwin" ||
        report.screenPermission !== "granted"
      ) {
        report.status = "blocked";
        report.reason =
          process.platform === "darwin"
            ? `OS screen recording permission is ${report.screenPermission}; no permission prompt was issued`
            : "This probe is restricted to the current macOS host; Windows/Linux native capture remains unverified";
        return;
      }
      const title = `WorkAnything native capture fixture ${randomUUID()}`;
      window = new BrowserWindow({
        title,
        width: 720,
        height: 480,
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webviewTag: false,
          backgroundThrottling: false,
        },
      });
      // Localhost is a secure context for getDisplayMedia. No network site or user page is loaded.
      fixtureServer = createServer((_request, response) => {
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.end(
          `<title>${title}</title><style>body{margin:0;background:#ebf1fd;color:#153e85;font:26px sans-serif;padding:40px}i{display:block;background:#2559d6;width:160px;height:90px;margin-top:30px}</style>WorkAnything · OS 창 캡처<br>이 임시 창만 저장합니다<i></i>`,
        );
      });
      await new Promise((resolve, reject) => {
        fixtureServer.once("error", reject);
        fixtureServer.listen(0, "127.0.0.1", resolve);
      });
      const target = `http://127.0.0.1:${fixtureServer.address().port}/`;
      const ready = new Promise((resolve) =>
        window.once("ready-to-show", resolve),
      );
      report.phase = "load-fixture";
      await window.loadURL(target);
      await ready;
      window.show();
      app.focus({ steal: true });
      window.focus();
      await new Promise((resolve) => setTimeout(resolve, 700));
      report.phase = "enumerate-native-source";
      const sources = await desktopCapturer.getSources({
        types: ["window"],
        // Enumerate IDs only. Never request thumbnails of unrelated user windows.
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      });
      const nativeId = window.getMediaSourceId();
      const byId = sources.find((source) => source.id === nativeId);
      const own = byId ?? sources.find((source) => source.name === title);
      report.selection = {
        sourceCount: sources.length,
        matchedById: Boolean(byId),
        matchedByTitle: Boolean(own && own.name === title),
        visible: window.isVisible(),
        focused: window.isFocused(),
        minimized: window.isMinimized(),
        ownTitleMatches: window.getTitle() === title,
      };
      if (!own) {
        report.status = "blocked";
        report.reason =
          "OS source enumeration did not return our visible fixture window by native ID or exact unique title";
        return;
      }
      // A distinct OS still-capture path isolates window capture from video delivery.
      // The identifier comes only from this BrowserWindow, never from another source.
      const cgWindowId = /^window:(\d+):/.exec(nativeId)?.[1];
      if (cgWindowId && Number(cgWindowId) > 0) {
        report.phase = "capture-own-native-still";
        try {
          const destination = path.join(output, "own-os-window-still.png");
          await promisify(execFile)(
            "/usr/sbin/screencapture",
            ["-x", "-o", "-l", cgWindowId, destination],
            { timeout: 4000, maxBuffer: 16384 },
          );
          const bytes = await readFile(destination);
          if (
            !bytes
              .subarray(0, 8)
              .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          )
            throw new Error("OS still API did not produce a PNG");
          report.stillCapture = {
            status: "passed",
            api: "screencapture -l exact own native window ID",
            bytes: bytes.length,
            width: bytes.readUInt32BE(16),
            height: bytes.readUInt32BE(20),
          };
        } catch (error) {
          report.stillCapture = { status: "blocked", reason: error.message };
        }
      }
      window.webContents.session.setDisplayMediaRequestHandler(
        (request, callback) => {
          // This fixture has exactly one trusted local renderer. Deny every other origin/frame.
          const sameURL = request.frame?.url === target;
          const sameFrame =
            request.frame?.processId ===
              window.webContents.mainFrame.processId &&
            request.frame?.routingId === window.webContents.mainFrame.routingId;
          report.mediaRequest = { sameURL, sameFrame };
          report.phase = "select-own-source";
          if (!sameURL || !sameFrame) return callback({});
          callback({ video: own });
        },
      );
      window.webContents.on("console-message", (details) => {
        const match = /^WA_NATIVE_PHASE:([a-z-]+)$/.exec(details.message ?? "");
        if (match) report.phase = match[1];
      });
      const captured = await window.webContents.executeJavaScript(
        `(async () => {
        const phase = value => console.info('WA_NATIVE_PHASE:'+value);
        const bounded = (promise,ms,name) => { let timer;return Promise.race([promise,new Promise((_,reject)=>timer=setTimeout(()=>reject(new Error(name+' timed out')),ms))]).finally(()=>clearTimeout(timer)); };
        phase('request-own-stream');
        const stream = await bounded(navigator.mediaDevices.getDisplayMedia({video:{frameRate:5},audio:false}),8000,'getDisplayMedia own source');
        phase('stream-granted');
        try { const video=document.createElement('video');video.muted=true;video.playsInline=true;video.style.cssText='position:fixed;right:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none';document.body.append(video);
          const loaded = new Promise((resolve,reject) => {video.addEventListener('loadeddata',resolve,{once:true});video.addEventListener('error',reject,{once:true});});
          video.srcObject=stream;phase('decode-own-frame');
          try { await bounded(video.play(),4000,'video.play'); } catch(error) {
            const track=stream.getVideoTracks()[0];throw new Error(error.message+' '+JSON.stringify({readyState:video.readyState,videoWidth:video.videoWidth,videoHeight:video.videoHeight,visibility:document.visibilityState,hasFocus:document.hasFocus(),track:track?{readyState:track.readyState,muted:track.muted,settings:track.getSettings()}:null}));
          }
          if(video.readyState < 2) await bounded(loaded,4000,'first decoded OS frame');
          if(!video.videoWidth || !video.videoHeight) throw new Error('OS stream has no decoded frame dimensions');
          phase('copy-decoded-frame');
          const canvas=document.createElement('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;
          canvas.getContext('2d').drawImage(video,0,0);return {url:canvas.toDataURL('image/png'),width:canvas.width,height:canvas.height,audioTracks:stream.getAudioTracks().length};
        } finally {stream.getTracks().forEach(track=>track.stop());}
      })()`,
        true,
      );
      const bytes = Buffer.from(captured.url.split(",")[1], "base64");
      await writeFile(path.join(output, "own-os-window.png"), bytes, {
        flag: "wx",
      });
      report.status = "passed";
      report.capture = {
        api: "OS window source → explicitly selected getDisplayMedia stream → one PNG frame",
        bytes: bytes.length,
        width: captured.width,
        height: captured.height,
        audioTracks: captured.audioTracks,
        selection:
          "native source ID, exact unique title fallback; unrelated window pixels never requested",
      };
      report.nativeInput = {
        status: "unverified",
        reason:
          "No OS accessibility/input permission or event injection was requested",
      };
    } catch (error) {
      report.status = "blocked";
      report.reason = error.message;
    } finally {
      clearTimeout(deadline);
      await finish();
    }
  })
  .catch(async (error) => {
    report.status = "blocked";
    report.reason = error.message;
    await finish();
  });
