/** Read-only web snapshots. This host never reads a checkout or executes project code in Node. */
import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import { transform } from "esbuild";

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_FILE_BYTES = 1_000_000;
const MAX_RUNS = 8;
const IDLE_MS = 5 * 60_000;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const safePath = (path) =>
  typeof path === "string" &&
  path.length > 0 &&
  Buffer.byteLength(path) <= 1024 &&
  !/[\\\x00-\x1f\x7f:%?#]/.test(path) &&
  path.split("/").every((part) => part && part !== "." && part !== "..");
const tokenEqual = (left, right) => {
  const a = Buffer.from(left ?? ""),
    b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};
const json = (response, status, value, headers = {}) => {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  response.end(JSON.stringify(value));
};
async function readJson(request) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_BYTES * 1.5) throw Error("요청 크기 제한을 초과했습니다");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function bridge(run) {
  // This is diagnostic transport, not a privileged command API. Nothing from
  // the project can cause a host file write or canvas mutation through it.
  return `<script>(()=>{
    const runId=${JSON.stringify(run.id)}, snapshotId=${JSON.stringify(run.snapshotId)}, nonce=${JSON.stringify(run.nonce)};
    const send=(type,data={})=>parent.postMessage({channel:'workanything.ide.v1',runId,snapshotId,nonce,type,...data},'*');
    const path=(raw)=>{try{return decodeURIComponent(new URL(raw).pathname.split('/').slice(3).join('/'))}catch{return ''}};
    let count=0; const report=(type,data)=>{if(count++<200)send(type,data)};
    let cssPick=null, swallowUntil=0;
    const consume=e=>{e.preventDefault();e.stopImmediatePropagation()};
    const stylePick=e=>{
      const request=cssPick; if(!request)return;
      const element=e.target instanceof Element?e.target:null;if(!element)return;
      const sheets=new Set(Array.from(document.styleSheets).map(sheet=>sheet.href?path(sheet.href):'').filter(Boolean));
      const matched=request.rules.filter(rule=>{try{return sheets.has(rule.path)&&rule.media.every(query=>matchMedia(query).matches)&&element.matches(rule.selector)}catch{return false}});
      const computed={},style=getComputedStyle(element);for(const property of new Set(matched.flatMap(rule=>rule.properties).slice(0,200)))computed[property]=style.getPropertyValue(property).slice(0,2000);
      send('style-pick',{requestId:request.requestId,matched:matched.map(rule=>rule.id),computed,element:{tag:element.tagName.toLowerCase(),id:element.id.slice(0,256),classes:Array.from(element.classList).join(' ').slice(0,256)}});
      cssPick=null;swallowUntil=performance.now()+500;
    };
    addEventListener('pointerdown',e=>{if(cssPick||performance.now()<swallowUntil)consume(e)},true);
    addEventListener('pointerup',e=>{if(cssPick){consume(e);stylePick(e)}else if(performance.now()<swallowUntil)consume(e)},true);
    for(const event of ['mousedown','mouseup','click'])addEventListener(event,e=>{if(cssPick||performance.now()<swallowUntil){consume(e);if(event==='click'&&cssPick)stylePick(e)}},true);
    addEventListener('error',e=>report('diagnostic',{message:String(e.message||'자산을 읽지 못했습니다').slice(0,2000),path:path(e.filename||e.target?.src||e.target?.href||''),line:e.lineno||0,column:e.colno||0}),true);
    addEventListener('unhandledrejection',e=>report('diagnostic',{message:String(e.reason?.message||e.reason).slice(0,2000)}));
    for(const level of ['log','warn','error']){const original=console[level];console[level]=(...args)=>{original.apply(console,args);const message=args.map(v=>{try{return typeof v==='string'?v:v instanceof Error?v.message:JSON.stringify(v)}catch{return '[값]'}}).join(' ').slice(0,2000);report('log',{level,message});if(level==='error')report('diagnostic',{message})}}
    addEventListener('securitypolicyviolation',e=>report('diagnostic',{message:'실행 정책이 자원 접근을 차단했습니다: '+e.violatedDirective,path:path(e.blockedURI)}));
    addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.isComposing){cssPick=null;e.preventDefault();e.stopImmediatePropagation();send('escape')}},true);
    addEventListener('webglcontextlost',e=>{e.preventDefault();report('diagnostic',{message:'WebGL context 손실 · 중지 후 다시 실행하세요'})},true);
    addEventListener('load',()=>requestAnimationFrame(()=>send('ready')));
    addEventListener('message',e=>{if(e.source!==parent||e.data?.channel!=='workanything.ide.v1'||e.data?.nonce!==nonce)return;
      if(e.data.type==='pick-css'&&typeof e.data.requestId==='string'&&e.data.requestId.length<=128&&Array.isArray(e.data.rules)&&e.data.rules.length<=500){cssPick={requestId:e.data.requestId,rules:e.data.rules.filter(rule=>rule&&typeof rule.id==='string'&&typeof rule.path==='string'&&typeof rule.selector==='string'&&rule.selector.length<=2048&&Array.isArray(rule.media)&&rule.media.every(query=>typeof query==='string'&&query.length<=4096)&&Array.isArray(rule.properties)&&rule.properties.every(property=>typeof property==='string'&&property.length<=128))}}
      if(e.data.type==='cancel-css-pick')cssPick=null;
      if(e.data.type==='capture'){try{const canvas=document.querySelector('canvas');if(!canvas)throw Error('이 프로필의 캡처는 canvas 화면만 지원합니다');const dataUrl=canvas.toDataURL('image/png');if(dataUrl.length>2800000)throw Error('캡처 크기 제한 초과');send('capture',{dataUrl})}catch(error){send('diagnostic',{message:error.message})}}
    });
  })();</script>`;
}

async function prepare(input) {
  const snapshot = input?.snapshot;
  if (
    !snapshot ||
    typeof snapshot.id !== "string" ||
    !/^[a-f0-9]{64}$/.test(snapshot.id) ||
    ![snapshot.projectId, snapshot.entryId, snapshot.profileId].every(
      (id) =>
        typeof id === "string" &&
        /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id),
    ) ||
    typeof input.nonce !== "string" ||
    !/^[\w-]{20,128}$/.test(input.nonce) ||
    !safePath(snapshot.entryPath) ||
    snapshot.profileVersion !== 1 ||
    !Array.isArray(snapshot.files) ||
    !snapshot.files.length ||
    snapshot.files.length > 512
  )
    throw Error("snapshot·entry·profile 형식을 확인하세요");
  const files = new Map();
  let bytes = 0;
  const diagnostics = [];
  for (const file of snapshot.files) {
    if (
      !safePath(file.path) ||
      files.has(file.path) ||
      typeof file.mediaType !== "string" ||
      !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(file.mediaType)
    )
      throw Error("파일 경로·MIME·중복을 확인하세요");
    if (!["utf-8", "binary"].includes(file.encoding))
      throw Error("지원하지 않는 인코딩입니다");
    if (file.encoding === "utf-8" && typeof file.text !== "string")
      throw Error("텍스트 원문이 없습니다");
    if (
      file.encoding === "binary" &&
      (typeof file.base64 !== "string" ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
          file.base64,
        ))
    )
      throw Error("바이너리 원문이 없습니다");
    const body = Buffer.from(
      file.encoding === "binary" ? file.base64 : file.text,
      file.encoding === "binary" ? "base64" : "utf8",
    );
    bytes += body.length;
    if (body.length > MAX_FILE_BYTES || bytes > MAX_BYTES)
      throw Error("파일·snapshot 크기 제한 초과");
    if (file.encoding === "utf-8" && sha(body) !== file.digest)
      throw Error("파일 digest가 원문과 다릅니다");
    if (file.encoding === "binary" && file.digest !== sha(body))
      throw Error("자산 digest가 원문과 다릅니다");
    files.set(file.path, { body, mediaType: file.mediaType });
    if (/\.(?:m?js|css)$/i.test(file.path) && file.encoding === "utf-8") {
      try {
        await transform(file.text, {
          loader: /\.css$/i.test(file.path) ? "css" : "js",
          sourcefile: file.path,
          logLevel: "silent",
        });
      } catch (error) {
        for (const message of error.errors ?? [])
          diagnostics.push({
            message: message.text,
            path: message.location?.file ?? file.path,
            line: message.location?.line ?? 0,
            column: (message.location?.column ?? -1) + 1,
          });
      }
    }
  }
  if (files.get(snapshot.entryPath)?.mediaType !== "text/html")
    throw Error("HTML entry 파일이 필요합니다");
  const identity = {
    projectId: snapshot.projectId,
    entryId: snapshot.entryId,
    entryPath: snapshot.entryPath,
    profileId: snapshot.profileId,
    profileVersion: snapshot.profileVersion,
    ...(snapshot.lockFileId ? { lockFileId: snapshot.lockFileId } : {}),
    files: snapshot.files.map((file) => ({
      id: file.id,
      path: file.path,
      mediaType: file.mediaType,
      encoding: file.encoding,
      ...(file.encoding === "utf-8"
        ? { text: file.text }
        : { assetRef: file.assetRef }),
      digest: file.digest,
    })),
  };
  if (sha(JSON.stringify(identity)) !== snapshot.id)
    throw Error("snapshot ID가 파일·entry·profile 입력과 다릅니다");
  return { snapshot, files, bytes, diagnostics, nonce: input.nonce };
}

export function createIdeHost({
  token,
  appOrigin,
  hostname = "localhost",
  port = 4792,
} = {}) {
  if (typeof token !== "string" || token.length < 32)
    throw Error("WA_IDE_HOST_TOKEN은 32자 이상이어야 합니다");
  const app = new URL(appOrigin ?? "http://127.0.0.1:5173");
  if (
    hostname !== "localhost" ||
    !["127.0.0.1"].includes(app.hostname) ||
    app.origin !== appOrigin ||
    app.username ||
    app.password ||
    !["http:", "https:"].includes(app.protocol)
  )
    throw Error(
      "첫 정적 프로필은 앱 127.0.0.1, 실행 localhost의 서로 다른 host에서만 지원합니다",
    );
  const runs = new Map();
  const prune = () => {
    for (const [id, run] of runs)
      if (run.expiresAt < Date.now()) runs.delete(id);
  };
  const timer = setInterval(prune, 30_000);
  timer.unref();
  let pending = 0;
  const server = createServer(async (request, response) => {
    try {
      prune();
      const expectedHost = `${hostname}:${server.address()?.port ?? port}`;
      if (request.headers.host !== expectedHost)
        return json(response, 403, { error: "실행 host가 다릅니다" });
      const url = new URL(request.url, `http://${expectedHost}`);
      if (url.pathname.startsWith("/r/")) {
        if (!["GET", "HEAD", "OPTIONS"].includes(request.method))
          return json(response, 405, { error: "읽기 전용 snapshot입니다" });
        const [, , capability, ...parts] = url.pathname.split("/");
        const run = [...runs.values()].find(
          (value) => value.capability === capability,
        );
        if (!run)
          return json(response, 404, {
            error: "중지되었거나 만료된 실행입니다",
          });
        const path = decodeURIComponent(parts.join("/"));
        if (!safePath(path))
          return json(response, 400, {
            error: "파일 경로가 유효하지 않습니다",
          });
        const file = run.files.get(path);
        if (!file)
          return json(
            response,
            404,
            { error: `snapshot에 파일이 없습니다: ${path}` },
            { "Access-Control-Allow-Origin": "null" },
          );
        const origin = `http://${expectedHost}/r/${capability}/`;
        const policy = `default-src 'none'; script-src ${origin} 'unsafe-inline'; style-src ${origin} 'unsafe-inline'; img-src ${origin} data: blob:; connect-src ${origin}; font-src ${origin} data:; media-src ${origin} blob:; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts`;
        const html = file.body.toString("utf8");
        const doctype = /^(\s*<!doctype[^>]*>)/i.exec(html);
        const body =
          file.mediaType === "text/html"
            ? Buffer.from(
                doctype
                  ? html.slice(0, doctype[0].length) +
                      bridge(run) +
                      html.slice(doctype[0].length)
                  : bridge(run) + html,
              )
            : file.body;
        response.writeHead(200, {
          "Content-Type":
            file.mediaType +
            (file.mediaType.startsWith("text/") ||
            file.mediaType === "application/javascript"
              ? "; charset=utf-8"
              : ""),
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "null",
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Cross-Origin-Resource-Policy": "cross-origin",
          "Referrer-Policy": "no-referrer",
          "X-WA-IDE-Snapshot": run.snapshotId,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": policy,
          "Permissions-Policy":
            "camera=(), microphone=(), geolocation=(), fullscreen=(), payment=(), usb=(), serial=(), clipboard-read=(), clipboard-write=()",
        });
        return response.end(request.method === "GET" ? body : undefined);
      }
      const cors = {
        "Access-Control-Allow-Origin": app.origin,
        Vary: "Origin",
      };
      if (request.headers.origin !== app.origin)
        return json(response, 403, { error: "허용한 앱 origin이 아닙니다" });
      if (request.method === "OPTIONS") {
        response.writeHead(204, {
          ...cors,
          "Access-Control-Allow-Headers": "authorization, content-type",
          "Access-Control-Allow-Methods": "GET, POST, DELETE, PATCH",
        });
        return response.end();
      }
      if (!tokenEqual(request.headers.authorization, `Bearer ${token}`))
        return json(
          response,
          401,
          { error: "실행 호스트 연결 키를 확인하세요" },
          cors,
        );
      if (url.pathname === "/health" && request.method === "GET")
        return json(
          response,
          200,
          {
            profile: "web-static",
            version: 1,
            runs: runs.size,
            preparing: pending,
            maxRuns: MAX_RUNS,
            filesystem: false,
            nativeExecution: false,
          },
          cors,
        );
      if (url.pathname === "/runs" && request.method === "POST") {
        if (runs.size + pending >= MAX_RUNS)
          return json(
            response,
            429,
            { error: "실행 예산을 모두 사용했습니다. 기존 실행을 중지하세요" },
            cors,
          );
        pending++;
        try {
          const prepared = await prepare(await readJson(request));
          if (request.aborted || response.destroyed) return;
          if (prepared.diagnostics.length)
            return json(
              response,
              422,
              {
                error: "소스 구문 오류 · 마지막 정상 화면을 보존했습니다",
                diagnostics: prepared.diagnostics,
              },
              cors,
            );
          const id = randomBytes(16).toString("hex"),
            capability = randomBytes(32).toString("hex");
          const run = {
            ...prepared,
            id,
            capability,
            snapshotId: prepared.snapshot.id,
            expiresAt: Date.now() + IDLE_MS,
          };
          runs.set(id, run);
          response.once("close", () => {
            if (!response.writableFinished) runs.delete(id);
          });
          return json(
            response,
            201,
            {
              id,
              snapshotId: run.snapshotId,
              url: `http://${expectedHost}/r/${capability}/${run.snapshot.entryPath}`,
              expiresAt: run.expiresAt,
            },
            cors,
          );
        } finally {
          pending--;
        }
      }
      const match = /^\/runs\/([a-f0-9]{32})$/.exec(url.pathname);
      if (match && request.method === "DELETE") {
        runs.delete(match[1]);
        return json(response, 200, { stopped: true }, cors);
      }
      if (match && request.method === "PATCH") {
        const run = runs.get(match[1]);
        if (!run)
          return json(response, 404, { error: "실행이 종료되었습니다" }, cors);
        run.expiresAt = Date.now() + IDLE_MS;
        return json(response, 200, { expiresAt: run.expiresAt }, cors);
      }
      return json(response, 404, { error: "대상이 없습니다" }, cors);
    } catch (error) {
      return json(
        response,
        400,
        { error: error instanceof Error ? error.message : "요청을 확인하세요" },
        request.headers.origin === app.origin
          ? { "Access-Control-Allow-Origin": app.origin }
          : {},
      );
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.on("close", () => {
    clearInterval(timer);
    runs.clear();
  });
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.WA_IDE_PORT ?? 4792);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("WA_IDE_PORT를 확인하세요");
  const server = createIdeHost({
    token: process.env.WA_IDE_HOST_TOKEN,
    appOrigin: process.env.WA_IDE_APP_ORIGIN ?? "http://127.0.0.1:5173",
    port,
  });
  server.listen(port, "127.0.0.1", () =>
    console.info(
      `WorkAnything 정적 실행 호스트 http://localhost:${port} · 업로드 snapshot만 제공`,
    ),
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => server.close());
}
