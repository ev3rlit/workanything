/** Explicit, separate Linux X11 capture host. The general desktop session stays unchanged. */
const { app, BrowserWindow, desktopCapturer, session } = require("electron");
const { createServer } = require("node:http");
const { timingSafeEqual, randomUUID } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const { NativeHost, fail, captureRequestAllowed } = require("./policy.cjs");
const { withCaptureOpen } = require("./open-lifetime.cjs");
const {
  missingActiveProperty,
  requireActiveWindow,
} = require("./x11-focus.cjs");
const execute = promisify(execFile),
  captureURL = pathToFileURL(path.join(__dirname, "capture.html")).href;
if (
  process.platform !== "linux" ||
  !process.env.DISPLAY ||
  process.env.XDG_SESSION_TYPE === "wayland"
)
  throw Error("NativeWindow host는 현재 Linux X11에서만 지원합니다");
if (process.env.WA_NATIVE_WINDOW_OPT_IN !== "1")
  throw Error("WA_NATIVE_WINDOW_OPT_IN=1 명시적 활성화가 필요합니다");
const token = process.env.WA_NATIVE_WINDOW_HOST_TOKEN,
  operatorToken = process.env.WA_NATIVE_WINDOW_OPERATOR_TOKEN;
if (
  !token ||
  Buffer.byteLength(token) < 32 ||
  !operatorToken ||
  Buffer.byteLength(operatorToken) < 32 ||
  token === operatorToken
)
  throw Error("서로 다른 32byte 이상 host/operator token이 필요합니다");
app.enableSandbox();
app.setPath(
  "userData",
  process.env.WA_NATIVE_WINDOW_PROFILE ||
    path.join(app.getPath("temp"), `wa-native-host-${randomUUID()}`),
);
const command = async (args, timeout = 3000) =>
  (
    await execute("xdotool", args, {
      encoding: "utf8",
      timeout,
      maxBuffer: 32768,
    })
  ).stdout.trim();
const start = async (pid) => {
  const stat = await readFile(`/proc/${pid}/stat`, "utf8");
  return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
};
async function alive(target) {
  if (
    (await command(["getwindowpid", target.window])) !== String(target.pid) ||
    (await start(target.pid)) !== target.started
  )
    fail("NATIVE_ENDED", "등록한 OS 창이 종료되거나 바뀌었습니다", 410);
}
const adapter = {
  async validate(input) {
    if (
      input.confirmation !== "register-exact-window" ||
      !/^[1-9]\d{0,9}$/.test(String(input.windowId)) ||
      !Number.isSafeInteger(input.pid) ||
      input.pid < 1 ||
      typeof input.title !== "string" ||
      !input.title ||
      input.title.length > 500
    )
      fail(
        "NATIVE_REGISTRATION",
        "명시적 exact window ID/PID/title 확인이 필요합니다",
      );
    const target = {
      window: String(input.windowId),
      pid: input.pid,
      started: await start(input.pid),
    };
    await alive(target);
    if ((await command(["getwindowname", target.window])) !== input.title)
      fail("NATIVE_REGISTRATION", "선택한 창 제목이 일치하지 않습니다");
    return target;
  },
  alive,
  async open(target) {
    return withCaptureOpen(async (owner) => {
      await alive(target);
      owner.check();
      const sources = await desktopCapturer.getSources({
        types: ["window"],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      });
      // Discovery may settle after cancellation; never create a late receiver.
      owner.check();
      const source = sources.find(
        (item) => item.id.split(":")[1] === target.window,
      );
      if (!source)
        fail("NATIVE_SOURCE", "명시적으로 선택한 창을 캡처할 수 없습니다");
      const isolated = session.fromPartition(`native-capture-${randomUUID()}`);
      const window = new BrowserWindow({
        show: false,
        width: 320,
        height: 240,
        webPreferences: {
          session: isolated,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webviewTag: false,
          backgroundThrottling: false,
        },
      });
      const contents = window.webContents;
      owner.attach(window, contents);
      let displayPending = false;
      const receiverReady = () =>
        owner.active && !window.isDestroyed() && !contents.isDestroyed();
      const ownCapture = (requestContents, details) =>
        receiverReady() &&
        displayPending &&
        requestContents === contents &&
        contents.getURL() === captureURL &&
        details.isMainFrame === true &&
        details.requestingUrl === captureURL;
      isolated.setPermissionRequestHandler(
        (requestContents, permission, callback, details) =>
          callback(
            receiverReady() &&
              requestContents === contents &&
              captureRequestAllowed(
                {
                  pending: displayPending,
                  ownContents: requestContents === contents,
                  currentURL: contents.getURL(),
                  expectedURL: captureURL,
                },
                permission,
                details,
              ),
          ),
      );
      isolated.setPermissionCheckHandler(
        (contents, permission, _origin, details) =>
          ownCapture(contents, details) &&
          (permission === "display-capture" ||
            (permission === "media" && details.mediaType === "video")),
      );
      isolated.setDisplayMediaRequestHandler((request, callback) => {
        // A renderer can disappear while getDisplayMedia is waiting. Reject before
        // touching its native mainFrame, and always settle the permission callback.
        if (!receiverReady() || !displayPending) return callback({});
        let frame;
        try {
          frame = contents.mainFrame;
        } catch {
          return callback({});
        }
        if (
          request.audioRequested ||
          !request.videoRequested ||
          request.frame?.url !== captureURL ||
          request.frame?.processId !== frame.processId ||
          request.frame?.routingId !== frame.routingId
        )
          return callback({});
        callback({ video: source });
      });
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
      contents.on("will-navigate", (event, url) => {
        if (url !== captureURL) event.preventDefault();
      });
      try {
        await window.loadURL(captureURL);
        owner.check();
        displayPending = true;
        const result = await contents.executeJavaScript(
          "window.startCapture().then(value => ({ok:true,value}), error => ({ok:false,error:{name:error.name,message:error.message}}))",
          true,
        );
        owner.check();
        if (!result.ok) {
          console.error(
            JSON.stringify({
              nativeStreamDiagnostic: true,
              error: result.error,
            }),
          );
          fail("NATIVE_STREAM", "선택한 창 스트림을 시작할 수 없습니다");
        }
        displayPending = false;
        const size = result.value;
        if (size.width > 1920 || size.height > 1440)
          fail("NATIVE_SIZE", "선택 창은 1920×1440 이하여야 합니다");
        await alive(target);
        owner.check();
        return { window, ...size };
      } catch (error) {
        console.error(
          JSON.stringify({
            nativeOpenDiagnostic: true,
            name: error?.name,
            message: String(error?.message ?? error),
          }),
        );
        displayPending = false;
        throw error;
      } finally {
        displayPending = false;
      }
    });
  },
  async captureAlive(capture) {
    if (
      !capture ||
      capture.window.isDestroyed() ||
      !(await capture.window.webContents.executeJavaScript(
        "window.isCaptureLive()",
      ))
    )
      fail("NATIVE_ENDED", "선택한 창 스트림이 종료되었습니다", 410);
  },
  async frame(capture, mime) {
    if (!capture || capture.window.isDestroyed())
      fail("NATIVE_ENDED", "창 스트림이 종료되었습니다", 410);
    try {
      const frame = await capture.window.webContents.executeJavaScript(
        `window.captureFrame(${JSON.stringify(mime)})`,
      );
      if (frame.image.length > 7 * 1024 * 1024)
        fail("NATIVE_FRAME_LIMIT", "캡처 크기 제한 초과");
      return frame;
    } catch {
      fail("NATIVE_ENDED", "선택한 창 프레임을 받을 수 없습니다", 410);
    }
  },
  async close(capture) {
    if (capture && !capture.window.isDestroyed()) capture.window.destroy();
  },
  async input(target, op, state, authorize) {
    await alive(target);
    const geometry = Object.fromEntries(
      (await command(["getwindowgeometry", "--shell", target.window]))
        .split("\n")
        .map((row) => row.split("=")),
    );
    if (+geometry.WIDTH !== state.width || +geometry.HEIGHT !== state.height)
      fail(
        "NATIVE_RESIZED",
        "창 크기가 바뀌었습니다. 최신 프레임을 받은 후 다시 입력하세요",
      );
    await command(["windowactivate", "--sync", target.window]);
    const focusBudget = {};
    const check = async () => {
      await alive(target);
      await adapter.captureAlive(state.capture);
      authorize();
    };
    const read = async (timeout) => {
      try {
        return await command(["getactivewindow"], timeout);
      } catch (error) {
        if (missingActiveProperty(error)) return null;
        throw error;
      }
    };
    await requireActiveWindow({
      expected: target.window,
      read,
      check,
      budget: focusBudget,
    });
    const dispatch = async (args) => {
      await requireActiveWindow({
        expected: target.window,
        read,
        check,
        budget: focusBudget,
      });
      authorize();
      return command(args);
    };
    if (op.type === "click") {
      if (
        ![op.x, op.y].every(Number.isFinite) ||
        op.x < 0 ||
        op.y < 0 ||
        op.x >= state.width ||
        op.y >= state.height
      )
        fail("NATIVE_INPUT", "클릭 좌표 범위 오류");
      await dispatch([
        "mousemove",
        "--window",
        target.window,
        String(Math.round(op.x)),
        String(Math.round(op.y)),
        "click",
        "1",
      ]);
    } else if (op.type === "text") {
      if (
        typeof op.text !== "string" ||
        !op.text ||
        op.text.length > 4096 ||
        op.text.includes("\0")
      )
        fail("NATIVE_INPUT", "입력 문자는 1~4096자입니다");
      await dispatch([
        "type",
        "--clearmodifiers",
        "--delay",
        "0",
        "--",
        op.text,
      ]);
    } else if (op.type === "key") {
      if (
        ![
          "Return",
          "BackSpace",
          "Tab",
          "Escape",
          "Left",
          "Right",
          "Up",
          "Down",
          "Home",
          "End",
          "Delete",
          "space",
          "ctrl+a",
        ].includes(op.key)
      )
        fail("NATIVE_INPUT", "지원하지 않는 키입니다");
      await dispatch(["key", "--clearmodifiers", op.key]);
    } else if (op.type === "scroll") {
      if (
        !Number.isFinite(op.deltaY) ||
        !op.deltaY ||
        Math.abs(op.deltaY) > 1000
      )
        fail("NATIVE_INPUT", "스크롤 범위 오류");
      await dispatch([
        "mousemove",
        "--window",
        target.window,
        String(Math.floor(state.width / 2)),
        String(Math.floor(state.height / 2)),
        "click",
        "--repeat",
        String(Math.max(1, Math.ceil(Math.abs(op.deltaY) / 120))),
        "--delay",
        "15",
        op.deltaY > 0 ? "5" : "4",
      ]);
    } else fail("NATIVE_INPUT", "지원하지 않는 OS 입력");
  },
};
let server,
  host,
  closing = false;
app
  .whenReady()
  .then(async () => {
    host = new NativeHost(adapter);
    const authorized = (request, secret) => {
      const actual = Buffer.from(request.headers.authorization ?? ""),
        expected = Buffer.from(`Bearer ${secret}`);
      return (
        actual.length === expected.length && timingSafeEqual(actual, expected)
      );
    };
    server = createServer(async (request, response) => {
      const json = (status, value) => {
        response.writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        response.end(JSON.stringify(value));
      };
      if (request.method === "GET" && request.url === "/health")
        return json(200, {
          ok: true,
          nativeWindowHost: true,
          platform: "linux-x11",
          sandbox: true,
          registrationsEphemeral: true,
        });
      const operator = request.url === "/operator/register";
      if (
        operator &&
        !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
          request.socket.remoteAddress,
        )
      )
        return json(403, {
          ok: false,
          code: "NATIVE_LOCAL_OPERATOR",
          message: "OS 창 등록은 호스트의 loopback에서만 가능합니다",
        });
      if (!authorized(request, operator ? operatorToken : token))
        return json(401, {
          ok: false,
          code: "NATIVE_AUTH",
          message: "호스트 인증이 필요합니다",
        });
      if (
        request.method !== "POST" ||
        !["/rpc", "/operator/register"].includes(request.url)
      )
        return json(404, {
          ok: false,
          code: "NOT_FOUND",
          message: "경로 없음",
        });
      try {
        let size = 0;
        const chunks = [];
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 128 * 1024) {
            json(413, {
              ok: false,
              code: "NATIVE_INPUT",
              message: "요청 크기 제한 초과",
            });
            return;
          }
          chunks.push(chunk);
        }
        const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        json(
          200,
          operator
            ? { registration: await host.register(input) }
            : await host.rpc(input),
        );
      } catch (error) {
        console.error(
          JSON.stringify({
            nativeWindowDiagnostic: true,
            code: error.code ?? "NATIVE_CAPTURE",
            name: error.name,
            message: String(error.message).slice(0, 1000),
          }),
        );
        json(error.status ?? 400, {
          ok: false,
          code: error.code ?? "NATIVE_CAPTURE",
          message: error.code
            ? error.message
            : "선택한 창의 상태와 X11 권한을 확인하세요",
        });
      }
    });
    server.requestTimeout = 15000;
    server.headersTimeout = 10000;
    const bind = process.env.WA_NATIVE_WINDOW_BIND ?? "127.0.0.1:4789",
      at = bind.lastIndexOf(":"),
      hostname = bind.slice(0, at),
      port = Number(bind.slice(at + 1));
    if (!hostname || !Number.isInteger(port) || port < 0 || port > 65535)
      throw Error("WA_NATIVE_WINDOW_BIND는 host:port입니다");
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, hostname, resolve);
    });
    console.log(
      JSON.stringify({
        ready: true,
        nativeWindowHost: true,
        platform: "linux-x11",
        port: server.address().port,
        sandbox: true,
        registrations: 0,
      }),
    );
  })
  .catch((error) => {
    console.error(error.message);
    app.exit(1);
  });
async function shutdown() {
  if (closing) return;
  closing = true;
  server?.close();
  server?.closeAllConnections();
  await host?.close();
  app.quit();
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => void shutdown());
app.on("window-all-closed", (event) => event?.preventDefault());
