#!/usr/bin/env node
/** Direct owned app: renderer-only CDP is detached before normal AppKit quit. */
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile, readdir, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const execute=promisify(execFile),root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
assert.equal(process.platform,'darwin','Normal AppKit probe is macOS only');
const run=path.join(root,'.analysis/product-runs',`${new Date().toISOString().replace(/[:.]/g,'-')}-desktop-gpu-quit-${randomUUID().slice(0,8)}`),privateDir=await mkdtemp(path.join(tmpdir(),'wa-gpu-quit-'));
await mkdir(run,{recursive:true,mode:0o700});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
let manifestPath=process.env.WA_DESKTOP_MANIFEST;
if(!manifestPath)for(const entry of (await readdir(path.join(root,'apps/desktop/dist'))).sort().reverse()) {
  const candidate=path.join(root,'apps/desktop/dist',entry,'desktop-build.json');
  try {await readFile(candidate);manifestPath=candidate;break;}catch{}
}
assert(manifestPath,'A completed packaged desktop manifest is required');
const build=JSON.parse(await readFile(manifestPath,'utf8')),profile=path.join(privateDir,'profile'),helper=path.join(privateDir,'normal-quit'),activate=path.join(privateDir,'activate-owned');
if(build.diagnosticOnly)assert.equal(build.status,'passed','Only a completed diagnostic package may run');
const comparisonValue=process.env.WA_DESKTOP_QUIT_PERFORMANCE_COMPARISON;
assert(comparisonValue===undefined||comparisonValue==='1','The performance comparison opt-in must be exactly1 or absent');
const performanceComparison=comparisonValue==='1',comparisonFeature='DeclarativePerformanceObserver',comparisonArgument=`--disable-features=${comparisonFeature}`;
const expectDpoStoreAbsent=build.runtimePolicy?.declarativePerformanceObserver==='disabled-on-macos';
const sampleMode=process.env.WA_DESKTOP_QUIT_SAMPLE_MODE??'slow-tail';
assert(['slow-tail','after-deadline'].includes(sampleMode),'Quit sample mode must be slow-tail or after-deadline');
const comparisonManifestSha='9de7295affde7a27a182e3ab81bade859e47fea2d4ba94f94c7c60e913949344';
if(performanceComparison){
  assert.equal(build.diagnosticOnly,true,'Performance comparison requires the explicitly selected original-phase diagnostic package');
  assert.equal(hash(await readFile(manifestPath)),comparisonManifestSha,'Comparison is restricted to the immutable69df7e30 diagnostic package');
  assert.equal(build.originalMainSha256,'e15c4dc9bec3c3f42c85b4d55bc73d5b638a408681af9210d4e48b2d1e45fafe');
  assert.equal(build.diagnosticMainSha256,'b8b42abfe0fe071dfe02137d2e983c63407b02fcf011c982da5ad657dec41a69');
}
const report={schemaVersion:1,status:'running',startedAt:new Date().toISOString(),package:{builtAt:build.builtAt,manifest:path.relative(root,manifestPath),electron:build.electron,rustProfile:build.rustProfile,executableSha256:hash(await readFile(build.executable)),manifestSha256:hash(await readFile(manifestPath))},rounds:[],sourceHashes:{}};
report.samplePolicy={mode:sampleMode,collectionSeconds:1,toolDeadlineMs:sampleMode==='after-deadline'?15000:2500,normalExitDeadlineMs:12000};
if(build.diagnosticOnly)Object.assign(report.package,{diagnosticOnly:true,originalManifestSha256:build.original.manifestSha256,originalMainSha256:build.originalMainSha256,diagnosticMainSha256:build.diagnosticMainSha256});
report.profilePolicyObservation={database:'declarative_performance_observer.db',expectAbsent:expectDpoStoreAbsent,
  expectationSource:expectDpoStoreAbsent?'Explicit package runtimePolicy.declarativePerformanceObserver=disabled-on-macos':'No package policy assertion; observation only',
  scope:'Own disposable profile names/stat only, no DB open. Normal OS ps argv cannot verify Electron app.commandLine.appendSwitch; only the explicit diagnostic CLI comparison checks its supplied argv.'};
if(performanceComparison)report.diagnosticComparison={feature:comparisonFeature,argument:comparisonArgument,fixedPackageManifestSha256:comparisonManifestSha,
  chromiumCommit:'dd78960ccd8a03a2fe1f629543d27783885b78e9',guardSources:[
    {url:'https://raw.githubusercontent.com/chromium/chromium/dd78960ccd8a03a2fe1f629543d27783885b78e9/content/browser/storage_partition_impl.cc',sha256:'4b6338ca50957ea1ff759ace79aa048178d8161b049a7b65c6bc6015eb39626e',lines:'1613-1617'},
    {url:'https://raw.githubusercontent.com/chromium/chromium/dd78960ccd8a03a2fe1f629543d27783885b78e9/third_party/blink/renderer/platform/runtime_enabled_features.json5',sha256:'5392a91cb03f5d0a427d5e0a0a06c9c1ef4f00cc8499dbce28fd7eec3a5a6e02',lines:'2228-2238'},
    {url:'https://raw.githubusercontent.com/chromium/chromium/dd78960ccd8a03a2fe1f629543d27783885b78e9/content/browser/declarative_performance_observer/declarative_performance_observer_store.cc',sha256:'bb381cfaa0d644b01be42f0364b3dd4a5c8c3c9a2042580e45de7745378b13c9',lines:'36-37,375-397,551-566'}],
  scope:'Diagnostic feature comparison only. Original-phase main, GPU scene, sandbox/security,12s deadline and normal quit assertions are unchanged. This is not a canonical product feature decision.'};
for(const file of ['scripts/tests/desktop-gpu-quit.mjs','scripts/tests/terminate-owned.swift','scripts/tests/activate-owned.swift'])report.sourceHashes[file]=hash(await readFile(path.join(root,file)));
const sdkSource=await readFile(path.join(root,'node_modules/playwright-core/lib/coreBundle.js'),'utf8'),start=sdkSource.indexOf('async _connectOverCDPInternal('),cdpSource=sdkSource.slice(start,start+5000);
assert(start>0&&cdpSource.includes('const closeAndWait = async () => await chromeTransport.closeAndWait();')&&cdpSource.includes('const browserProcess = { close: doClose, kill: doClose };')&&cdpSource.includes('await closeAndWait();'));
report.sdk={version:JSON.parse(await readFile(path.join(root,'node_modules/playwright-core/package.json'),'utf8')).version,coreBundleSha256:hash(sdkSource),contract:'Installed connectOverCDPImpl supplies browserProcess.close=doClose; doClose awaits transport closeAndWait and artifact cleanup. Public Browser.close disconnects this connection, rather than issuing Electron app.quit.'};
const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('WA_')||key==='ELECTRON_RUN_AS_NODE'||key==='NODE_OPTIONS')delete env[key];
Object.assign(env,{WA_DESKTOP_TEST_MODE:'1',WA_DESKTOP_TEST_PROFILE:profile});
if(build.diagnosticOnly)env.WA_DESKTOP_QUIT_TRACE='1';
let app,ownedServer,browser,witness,fixture,activePage,appStderr='',appStdout='',diagnosticEndpoint,currentRound,slowTailCollection;
const rendererConnections=new WeakMap();
const diagnosticKey=randomUUID(),diagnosticServer=createServer((request,response)=>{
  if(request.method!=='POST'||request.url!==`/${diagnosticKey}`){response.writeHead(404).end();return;}
  let body='';request.setEncoding('utf8');request.on('data',part=>{body+=part;if(body.length>4096)request.destroy();});
  request.on('end',()=>{try{
    const value=JSON.parse(body),allowed=['status','beforeunload','pagehide','unload'];
    if(!currentRound||value.round!==currentRound.index||!allowed.includes(value.event))throw Error('Invalid diagnostic event');
    // Only codes/booleans from this disposable fixture; no URL, token or document text.
    const item={event:value.event,receivedAt:new Date().toISOString(),rendererAt:Number(value.at),
      connection:['online','offline','connecting','denied','unknown'].includes(value.connection)?value.connection:'unknown',
      serverSaved:value.serverSaved===true,deviceStored:value.deviceStored===true,deviceBusy:value.deviceBusy===true,
      guardWouldWarn:value.guardWouldWarn===true,localError:value.localError===true,
      pending:Number.isSafeInteger(value.pending)?value.pending:null};
    currentRound.rendererObservations.push(item);if(currentRound.rendererObservations.length>200)currentRound.rendererObservations.shift();
    response.writeHead(204).end();
  }catch{response.writeHead(400).end();}});
});
const safeText=value=>{let text=String(value).replaceAll(privateDir,'[private-fixture]').replace(/(?:https?|wss?|file):\/\/[^\s"']+/g,'[fixture-url]');for(const token of[fixture?.owner?.token,fixture?.observer?.token])if(token)text=text.replaceAll(token,'[fixture-credential]');return text;};
const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}};
async function eventually(check,ms=15000) {const end=Date.now()+ms;while(Date.now()<end){if(await check())return;await new Promise(resolve=>setTimeout(resolve,80));}throw Error(`Owned fixture condition exceeded ${ms}ms`);}
async function bounded(promise,ms,stage) {let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(`${stage} exceeded ${ms}ms`)),ms);})]);}finally{clearTimeout(timer);}}
async function performanceStoreFiles(){
  const files=[];let entries=0;const started=performance.now();
  const walk=async(directory,depth)=>{
    assert(depth<=12,'Own profile DB observation exceeded depth bound');
    for(const entry of await readdir(directory,{withFileTypes:true})){
      assert(++entries<=20000,'Own profile DB observation exceeded entry bound');
      const file=path.join(directory,entry.name);
      if(entry.isSymbolicLink())continue;
      if(entry.isDirectory())await walk(file,depth+1);
      else if(/^declarative_performance_observer\.db(?:-(?:journal|wal|shm))?$/.test(entry.name)){
        const value=await lstat(file);files.push({file:path.relative(profile,file),bytes:value.size});
      }
    }
  };
  await walk(profile,0);
  return{observedAt:new Date().toISOString(),files,durationMs:performance.now()-started,
    method:'Read-only directory/stat inspection of this own disposable profile. The Chromium-defined DPO database is never opened or read.'};
}
async function cleanup() {
  if(browser)await bounded(browser.close(),3000,'CDP failure disconnect').catch(()=>{});
  if(witness)await witness.close().catch(()=>{});
  if(app&&app.exitCode===null&&app.signalCode===null){report.forcedFailureCleanup={appPid:app.pid,requestedAt:new Date().toISOString(),doesNotCountAsNormalQuit:true};const closed=once(app,'close');try{process.kill(-app.pid,'SIGKILL');}catch{app.kill('SIGKILL');}await bounded(closed,3000,'owned failure cleanup').catch(()=>{});}
  // Rust parent-EOF policy should stop it. A failure is recorded before cleanup;
  // this path touches only the PID read from this private fixture's owner record.
  if(ownedServer&&alive(ownedServer)){process.kill(ownedServer,'SIGTERM');await eventually(()=>!alive(ownedServer),3000).catch(()=>{});}
}
async function sampleOwnedApp(pid,name) {
  const deadlineMs=report.samplePolicy.toolDeadlineMs;
  const result={appPid:pid,startedAt:new Date().toISOString(),appAliveAtStart:alive(pid),deadlineMs};
  const start=performance.now(),file=path.join(run,name);
  try {
    assert(result.appAliveAtStart,'Exact owned app PID already exited before sampling');
    await execute('/usr/bin/sample',[String(pid),'1','1','-file',file],{timeout:deadlineMs,maxBuffer:65536});
    const bytes=await readFile(file);Object.assign(result,{status:'collected',file:path.basename(file),bytes:bytes.length,sha256:hash(bytes)});
  }catch(error){Object.assign(result,{status:'unavailable',error:safeText(error.message),stderr:safeText(error.stderr??'')});}
  result.appAliveAtEnd=alive(pid);result.durationMs=performance.now()-start;result.finishedAt=new Date().toISOString();return result;
}
async function failureQuitDiagnostics(round) {
  const result={startedAt:new Date().toISOString(),afterOriginalFailure:true,
    atDeadline:{appPid:app?.pid,appAlive:!!app?.pid&&alive(app.pid),exitCode:app?.exitCode,signal:app?.signalCode,serverPid:ownedServer,serverAlive:!!ownedServer&&alive(ownedServer)},
    latestRendererObservation:round?.rendererObservations.at(-1)??null};
  await writeFile(path.join(run,'quit-deadline.json'),JSON.stringify({status:'failed',error:report.error,stage:round?.stage,...result},null,2)+'\n',{flag:'wx'});
  if(app?.pid&&alive(app.pid)) {
    try {
      const {stdout}=await execute('/bin/ps',['-p',[app.pid,ownedServer].filter(Boolean).join(','),'-o','pid=,ppid=,stat=,etime=,%cpu=,rss=,comm='],{timeout:1000,maxBuffer:32768});
      result.ownedProcessState=safeText(stdout);
    }catch(error){result.ownedProcessStateError=safeText(error.message);}
    if(report.slowTailSample?.appPid===app.pid) {
      await slowTailCollection;
      result.mainThreadSample={...report.slowTailSample,reusedSlowTailSample:true};
    }else result.mainThreadSample=await sampleOwnedApp(app.pid,'own-app-sample.txt');
  }
  // Reattachment occurs only after the original 12s failure has been sealed.
  // It is observation, not a second quit request or a way to promote failure.
  const connection=round&&rendererConnections.get(round);
  if(app?.pid&&alive(app.pid)&&connection)try {
    browser=await chromium.connectOverCDP(connection.endpoint,{timeout:2500});
    result.rendererCdpReattachedAfterFailure=true;
    const pages=browser.contexts().flatMap(context=>context.pages()),page=pages.find(page=>page.url().startsWith(connection.origin));
    if(page) {
      result.rendererState=await bounded(page.evaluate(()=>{
        const status=document.querySelector('.save-status'),detail=document.querySelector('.save-detail'),text=status?.textContent??'';
        return {visible:document.visibilityState==='visible',focused:document.hasFocus(),statusPresent:!!status,
          serverSaved:text.includes('서버에 저장됨'),deviceStored:detail?.textContent?.includes('기기에 저장됨')??false,
          deviceBusy:detail?.textContent?.includes('기기 저장 중')??false,guardWouldWarn:/저장 중|오프라인|로컬에/.test(text),
          statusCodes:[...status?.classList??[]].filter(value=>value.startsWith('status-')),hasHtmlDialog:!!document.querySelector('dialog[open]')};
      }),2000,'post-failure renderer status');
      await bounded(page.screenshot({path:path.join(run,'failure-after-quit-renderer.png'),timeout:2000}),2300,'post-failure owned renderer screenshot');
      result.screenshot='failure-after-quit-renderer.png';
    }else result.rendererState={pageMissing:true};
  }catch(error){result.rendererObservationError=safeText(error.message);}
  result.nativeModalDirectlyObserved=false;
  result.limit=build.diagnosticOnly
    ? 'Renderer DOM does not directly observe Electron native showMessageBox. This separate diagnostic repack records its main save-query/dialog decisions and quit events in structured stderr. A later CDP attachment is diagnostic only.'
    : 'Renderer DOM cannot prove whether Electron native showMessageBox is open. Main public quit events are unobserved in this unchanged no-Node-inspector package. A later CDP attachment is diagnostic only.';
  result.finishedAt=new Date().toISOString();return result;
}
async function json(base,route,data,token) {
  const response=await fetch(base+route,{method:data===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{}),signal:AbortSignal.timeout(10000)});
  const result=await response.json();assert(response.ok,`${route}: ${response.status} ${result.message??result.code??''}`);return result;
}
const node=(id,kind,x,y,data,text='')=>({id,kind,title:id,x,y,width:300,height:150,z:0,color:'#eef2ff',text,data,contentVersion:1});
async function prepare(base) {
  const stamp=randomUUID(),password=`GPU-quit-${randomUUID()}!`;
  const owner=await json(base,'/api/register',{name:'native-gpu-owner',email:`gpu-owner-${stamp}@example.test`,password}),observer=await json(base,'/api/register',{name:'native-gpu-observer',email:`gpu-observer-${stamp}@example.test`,password});
  const {project}=await json(base,'/api/projects',{title:'GPU 활성·정상 종료'},owner.token),{canvas}=await json(base,`/api/projects/${project.id}/canvases`,{title:'디버거 분리·시간 Shader'},owner.token);
  await json(base,`/api/projects/${project.id}/members`,{email:observer.user.email,role:'editor'},owner.token);
  const uniforms={namespace:'workanything.shader.v1',uniforms:{}},stops={a:{id:'a',order:0,offset:0,color:'#e35893'},b:{id:'b',order:1,offset:1,color:'#3e67d6'}};
  const fillSource='void mainImage(out vec4 color, in vec2 coord) { vec2 uv=coord/u_resolution; color=vec4(uv.x,0.5+0.4*sin(u_time+uv.y*5.0),0.8,1.0); }';
  const effectSource='void mainImage(out vec4 color, in vec2 coord) { vec2 uv=coord/u_resolution; vec4 base=texture(u_content,uv); color=vec4(base.rgb*(0.8+0.2*sin(u_time+uv.x*4.0)),base.a); }';
  const mesh={rows:2,columns:2,points:Object.fromEntries(['#ef6c93','#ffc56a','#68d1c5','#8295ff'].map((color,index)=>{const id=`p${index}`,row=Math.floor(index/2),column=index%2;return[id,{id,row,column,x:column*100,y:row*100,color,opacity:1}];}))};
  const objects=[node('gpu-fill-source','shader',10000,0,{hidden:true,shader:uniforms},fillSource),node('gpu-effect-source','shader',10000,0,{hidden:true,shader:uniforms},effectSource),
    node('gpu-fill','shape',0,0,{design:{fills:{f:{id:'f',order:0,type:'shader',shaderId:'gpu-fill-source'}}}}),
    node('gpu-effect','shape',340,0,{design:{radius:12,typography:{size:20},fills:{s:{id:'s',order:0,type:'solid',color:'#f3c48b'}},shadows:{s:{id:'s',order:0,x:3,y:4,blur:3,spread:1,color:'#27344e70'}},shaderEffects:{e:{id:'e',order:0,shaderId:'gpu-effect-source',enabled:true}}}},'시간 효과 · 실제 캔버스'),
    node('gpu-mesh','shape',0,210,{design:{fills:{m:{id:'m',order:0,type:'mesh',mesh}}}}),node('gpu-angular','shape',340,210,{design:{fills:{a:{id:'a',order:0,type:'angular',stops}}}}),
    ...[{id:'gpu-angular-zero',angle:0,cx:0,cy:100,rx:100,ry:200},{id:'gpu-angular-turn',angle:360},{id:'gpu-angular-negative',angle:-360}].map(({id,...geometry},index)=>({...node(id,'shape',index*130,420,{design:{fills:{a:{id:'a',order:0,type:'angular',stops,...geometry}}}}),width:110,height:100})),
    {...node('gpu-note','sticky',420,420,{},'디버거를 분리한 뒤에도 문서 연결 확인'),width:220,height:100}];
  await json(base,`/api/canvases/${canvas.id}/commands`,{protocolVersion:1,schemaVersion:1,idempotencyKey:randomUUID(),operations:objects.map(object=>({type:'create',object}))},owner.token);
  return{owner,observer,canvas,project};
}
async function observeDocument(base) {
  const socket=new WebSocket(base.replace(/^http/,'ws')+`/api/canvases/${fixture.canvas.id}/ws`),messages=[];let ready=false,failure='';
  socket.addEventListener('open',()=>socket.send(JSON.stringify({type:'auth',token:fixture.observer.token})));
  socket.addEventListener('message',event=>{try{const value=JSON.parse(String(event.data));if(value.type==='sync')ready=true;if(value.type==='error')failure=value.code??'WS_ERROR';if(value.type==='presence'){messages.push({clientId:value.clientId,userId:value.userId,appliedRevision:value.appliedRevision,left:value.left===true});if(messages.length>2000)messages.shift();}}catch{failure='Invalid witness message';}});
  socket.addEventListener('error',()=>{failure='Witness socket error';});
  await eventually(()=>{if(failure)throw Error(failure);return ready;});
  const heartbeat=setInterval(()=>{if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'presence',selection:[]}));},5000);
  return{messages,close:async()=>{clearInterval(heartbeat);if(socket.readyState===WebSocket.CLOSED)return;const end=new Promise(resolve=>socket.addEventListener('close',resolve,{once:true}));socket.close(1000,'fixture complete');await bounded(end,3000,'witness socket close');}};
}
try {
  diagnosticServer.listen(0,'127.0.0.1');await once(diagnosticServer,'listening');
  diagnosticEndpoint=`http://127.0.0.1:${diagnosticServer.address().port}/${diagnosticKey}`;
  await execute('/usr/bin/swiftc',[path.join(root,'scripts/tests/terminate-owned.swift'),'-module-cache-path',path.join(privateDir,'swift-modules'),'-o',helper],{timeout:45000,env,maxBuffer:1024*1024});
  await execute('/usr/bin/swiftc',[path.join(root,'scripts/tests/activate-owned.swift'),'-module-cache-path',path.join(privateDir,'swift-modules'),'-o',activate],{timeout:45000,env,maxBuffer:1024*1024});
  await mkdir(profile,{recursive:true,mode:0o700});
  await writeFile(path.join(profile,'desktop.json'),JSON.stringify({mode:'local',endpoint:'',localPort:0}),{mode:0o600,flag:'wx'});
  for(let index=0;index<3;index++) {
    const round={index:index+1,status:'running',stage:'native-startup',startedAt:new Date().toISOString(),noNodeInspector:true,rendererCdpOnly:true,rendererObservations:[],processEvents:[]};report.rounds.push(round);currentRound=round;
    const launchArgs=['--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',...(performanceComparison?[comparisonArgument]:[])];
    app=spawn(build.executable,launchArgs,{cwd:privateDir,env,detached:true,stdio:['ignore','pipe','pipe']});
    round.appPid=app.pid;appStderr='';appStdout='';app.on('error',error=>{round.spawnError=error.message;});
    const event=(name,details={})=>round.processEvents.push({event:name,at:new Date().toISOString(),stage:round.stage,...details});
    app.on('exit',(code,signal)=>event('child-exit',{code,signal}));app.on('close',(code,signal)=>event('child-stdio-close',{code,signal}));
    app.stdout.on('data',bytes=>{appStdout=(appStdout+safeText(bytes.toString())).slice(-12000);event('child-stdout',{text:safeText(bytes.toString())});});
    const closed=once(app,'close');void closed.catch(()=>{});let debugEndpoint,nodeInspector=false;app.stderr.on('data',bytes=>{const text=bytes.toString();appStderr=(appStderr+text).slice(-16000);debugEndpoint??=appStderr.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:[0-9]+\/\S+)/)?.[1];nodeInspector||=/^Debugger listening on /m.test(appStderr);event('child-stderr',{text:safeText(text)});});
    let owner;
    await eventually(async()=>{
      if(round.spawnError)throw Error(`Native app spawn failed: ${round.spawnError}`);
      if(app.exitCode!==null||app.signalCode!==null)throw Error(`Native app exited during startup: exit=${app.exitCode}, signal=${app.signalCode}`);
      try{owner=JSON.parse(await readFile(path.join(profile,'server/owner.json'),'utf8'));return owner.mode==='parent-managed'&&(await fetch(owner.endpoint+'/api/ready',{signal:AbortSignal.timeout(300)})).ok;}catch{return false;}
    },25000);
    const serverPid=owner.pid;assert(Number.isSafeInteger(serverPid)&&serverPid>1);assert.notEqual(serverPid,app.pid);
    if(performanceComparison){
      const {stdout}=await execute('/bin/ps',['-p',String(app.pid),'-o','args='],{timeout:1000,maxBuffer:32768});
      const features=stdout.match(/--disable-features=\S+/g)??[];
      assert.deepEqual(features,[comparisonArgument],'Exact owned app must receive only the confirmed performance feature switch');
      assert(!/--(?:no-sandbox|disable-gpu|disable-web-security)(?:\s|$)/.test(stdout),'GPU/security switches must not change');
      round.comparisonArgv={appPid:app.pid,spawnArgs:launchArgs,observedFeatureArguments:features,gpuSecuritySwitchesUnchanged:true};
    }
    const {stdout:parent}=await execute('/bin/ps',['-p',String(serverPid),'-o','ppid='],{timeout:1000});assert.equal(Number(parent.trim()),app.pid,'Only the server spawned by this exact app is observed/cleaned');
    ownedServer=serverPid;
    Object.assign(round,{appPid:app.pid,serverPid:ownedServer,ready:true,instanceId:owner.instanceId??owner.instance});
    assert.equal(new URL(owner.endpoint).hostname,'127.0.0.1');
    round.stage='prepare-accounts-and-document';fixture??=await prepare(owner.endpoint);
    round.stage='observe-authenticated-peer';
    witness=await observeDocument(owner.endpoint);
    round.stage='connect-renderer-cdp';
    await eventually(()=>!!debugEndpoint,10000);assert.equal(nodeInspector,false);
    rendererConnections.set(round,{endpoint:debugEndpoint,origin:owner.endpoint});
    browser=await chromium.connectOverCDP(debugEndpoint,{timeout:10000});
    const context=browser.contexts()[0];await eventually(()=>context.pages().some(page=>page.url().startsWith(owner.endpoint)),10000);
    const page=context.pages().find(page=>page.url().startsWith(owner.endpoint));
    activePage=page;round.stage='open-gpu-canvas';
    page.setDefaultTimeout(5000);page.setDefaultNavigationTimeout(10000);
    await page.addInitScript(({endpoint,index,recoveryKey,canvasId})=>{
      let last='',statusObserver,rootObserver;
      const send=event=>{
        const status=document.querySelector('.save-status'),detail=document.querySelector('.save-detail'),text=status?.textContent??'';
        let recovery;try{recovery=JSON.parse(localStorage.getItem(recoveryKey)??'{}')[canvasId];}catch{}
        const value={event,round:index,connection:['online','offline','connecting','denied'].find(value=>status?.classList.contains('status-'+value))??'unknown',
          serverSaved:text.includes('서버에 저장됨'),deviceStored:detail?.textContent?.includes('기기에 저장됨')??false,
          deviceBusy:detail?.textContent?.includes('기기 저장 중')??false,guardWouldWarn:/저장 중|오프라인|로컬에/.test(text),
          pending:Number.isSafeInteger(recovery?.pending)?recovery.pending:null,localError:!!recovery?.localError};
        const signature=JSON.stringify(value);if(event==='status'&&signature===last)return;last=signature;
        navigator.sendBeacon(endpoint,JSON.stringify({...value,at:Date.now()}));
      };
      const attach=()=>{const status=document.querySelector('.save-status');if(!status)return;
        rootObserver?.disconnect();statusObserver=new MutationObserver(()=>send('status'));
        statusObserver.observe(status,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class']});send('status');};
      rootObserver=new MutationObserver(attach);rootObserver.observe(document,{subtree:true,childList:true});attach();
      for(const event of ['beforeunload','pagehide','unload'])window.addEventListener(event,()=>send(event));
    },{endpoint:diagnosticEndpoint,index:round.index,recoveryKey:`workanything.recovery.v1.${fixture.owner.user.id}`,canvasId:fixture.canvas.id});
    await page.addInitScript(()=>{window.__gpuQuitStats={renders:0};window.addEventListener('workanything:material-metrics',event=>{window.__gpuQuitStats=event.detail;});});
    await page.goto(owner.endpoint);await page.evaluate(auth=>localStorage.setItem('workanything.auth.v1',JSON.stringify(auth)),fixture.owner);
    await page.goto(owner.endpoint+`/#canvas=${fixture.canvas.id}`);await page.reload();await page.bringToFront();
    round.visibilityBefore=await page.evaluate(()=>({state:document.visibilityState,focus:document.hasFocus()}));
    if(round.visibilityBefore.state!=='visible'||!round.visibilityBefore.focus) {
      round.stage='activate-exact-owned-app';
      const {stdout}=await execute(activate,[String(app.pid),build.executable],{timeout:4000,env,maxBuffer:65536});assert.equal(stdout.trim(),'owned-activation-requested');round.ownedActivationRequested=true;
      await eventually(()=>page.evaluate(()=>document.visibilityState==='visible'),5000);
    }
    round.visibilityAfter=await page.evaluate(()=>({state:document.visibilityState,focus:document.hasFocus()}));
    const visual=id=>page.locator(`.canvas-surface .canvas-object[data-object-id="${id}"] [data-design-node="${id}"]`);
    const effect=visual('gpu-effect').locator('.shader-effect-surface canvas');
    round.stage='await-effect-ready';await eventually(async()=>await visual('gpu-effect').getAttribute('data-effect-ready')==='true',15000);
    const time=Number(await effect.getAttribute('data-time'));
    round.stage='await-effect-time-progress';round.effectTimeBefore=time;
    await eventually(async()=>Number(await effect.getAttribute('data-time'))>time,10000);
    const angularIds=['gpu-angular','gpu-angular-zero','gpu-angular-turn','gpu-angular-negative'];
    for(const id of ['gpu-fill','gpu-mesh',...angularIds]) {
      round.stage=`await-${id}-png`;
      await eventually(async()=>await visual(id).evaluate(el=>getComputedStyle(el).backgroundImage.includes('data%3Aimage%2Fpng')),10000);
    }
    round.stage='sample-default-angular-gpu-raster';
    const angularSamples={};
    for(const id of angularIds) {
      round.stage=`sample-${id}-gpu-raster`;
      const samples=await bounded(visual(id).evaluate(async el=>{
        const background=getComputedStyle(el).backgroundImage;
        if(!background.startsWith('url("')||!background.endsWith('")'))throw Error('Expected the actual common SVG background');
        const image=new Image();image.src=background.slice(5,-2);await image.decode();
        const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);
        return [[.25,.25],[.75,.75]].map(([x,y])=>[...ctx.getImageData(Math.floor(x*canvas.width),Math.floor(y*canvas.height),1,1).data]);
      }),4000,`${id} GPU raster decode`);
      assert(samples.every(pixel=>pixel[3]===255),`${id} has opaque rendered GPU pixels`);
      assert(samples[0].slice(0,3).some((value,i)=>Math.abs(value-samples[1][i])>5),`${id} has distinct interpolated GPU colors`);
      angularSamples[id]=samples;
    }
    round.stage='await-durable-save';
    await eventually(async()=>await page.locator('.save-status').textContent().then(text=>text.includes('서버에 저장됨'))&&await page.locator('.save-detail').textContent().then(text=>text.includes('기기에 저장됨')),10000);
    const before=await page.evaluate(()=>window.__gpuQuitStats);assert(before.renders>=4);
    const screenshot=`gpu-canvas-${index+1}.png`;await page.screenshot({path:path.join(run,screenshot),timeout:6000});
    assert.equal(before.errors,0,'The GPU scene must compile without a material fallback error');
    round.gpu={effectTimeBefore:time,effectTimeAfter:Number(await effect.getAttribute('data-time')),metrics:before,angularSamples,screenshot,screenshotSha256:hash(await readFile(path.join(run,screenshot)))};
    round.stage='await-native-presence';
    await eventually(()=>witness.messages.some(message=>message.userId===fixture.owner.user.id&&!message.left&&message.appliedRevision),5000);
    const nativeClient=witness.messages.findLast(message=>message.userId===fixture.owner.user.id&&!message.left&&message.appliedRevision).clientId;
    let disconnected=false;browser.on('disconnected',()=>{disconnected=true;});
    round.stage='detach-renderer-cdp';
    await bounded(browser.close(),5000,'renderer CDP disconnect');assert.equal(browser.isConnected(),false);assert(disconnected);browser=undefined;
    activePage=undefined;
    assert(alive(app.pid)&&alive(ownedServer));round.rendererDebuggerDisconnected=true;
    const target=await json(owner.endpoint,`/api/canvases/${fixture.canvas.id}/commands`,{protocolVersion:1,schemaVersion:1,idempotencyKey:randomUUID(),operations:[{type:'patch',id:'gpu-note',changes:{title:`디버거 해제 후 ${index+1}`}}]},fixture.observer.token);
    const current=await json(owner.endpoint,`/api/canvases/${fixture.canvas.id}`,undefined,fixture.observer.token),revision=target.revision??current.revision;
    round.stage='await-same-native-connection-applied-after-detach';
    await eventually(()=>witness.messages.some(message=>message.userId===fixture.owner.user.id&&message.clientId===nativeClient&&message.appliedRevision===revision&&!message.left),10000);
    round.documentSurvivedDetach={nativeClientId:nativeClient,appliedRevision:revision,sameSocketAfterNewPeerChange:true};
    await witness.close();witness=undefined;
    // The remote apply is acknowledged after two renderer RAFs; leave time for
    // IndexedDB durability before the real app's unsaved-change quit guard.
    await new Promise(resolve=>setTimeout(resolve,1500));
    round.performanceStoreBeforeQuit=await bounded(performanceStoreFiles(),2000,'own DPO DB file observation').catch(error=>({unavailable:true,error:safeText(error.message)}));
    if(expectDpoStoreAbsent){assert(!round.performanceStoreBeforeQuit.unavailable,'Package DPO policy cannot be verified: profile observation unavailable');assert.equal(round.performanceStoreBeforeQuit.files.length,0,'Package disabled-DPO policy must leave no own DPO database files');}
    const start=performance.now();
    round.stage='normal-appkit-termination';
    round.rendererStateAtQuitRequest=round.rendererObservations.at(-1)??null;
    event('appkit-termination-request');
    const {stdout}=await execute(helper,[String(app.pid),build.executable],{timeout:4000,env,maxBuffer:65536});
    assert.equal(stdout.trim(),'normal-termination-requested');round.normalTerminationRequested=true;
    const processTimer=setInterval(()=>{
      const appAlive=alive(app.pid),serverAlive=alive(ownedServer);
      event('quit-wait-state',{appAlive,serverAlive,exitCode:app.exitCode,signal:app.signalCode});
      if(sampleMode==='slow-tail'&&!report.slowTailSample&&appAlive&&!serverAlive&&performance.now()-start>=2000) {
        const pid=app.pid;
        report.slowTailSample={status:'collecting',appPid:pid,round:round.index,quitElapsedMs:performance.now()-start,
          reason:'Exact owned app still alive at least2s after normal quit request, own server already gone.',
          observationOverhead:'One1-second macOS sample with2.5s tool deadline runs concurrently; it may perturb the sampled process. Original12s normal-exit assertion is neither paused nor extended.'};
        const trigger={...report.slowTailSample};event('slow-tail-sample-request',{pid});
        slowTailCollection=sampleOwnedApp(pid,'own-app-slow-tail-sample.txt').then(value=>{
          report.slowTailSample={...trigger,...value};event('slow-tail-sample-finished',{status:value.status,durationMs:value.durationMs});
        });
      }
    },500);
    let exitCode,signal;try{[exitCode,signal]=await bounded(closed,12000,'normal owned app exit');}finally{clearInterval(processTimer);}
    round.exitMs=performance.now()-start;round.exitCode=exitCode;round.signal=signal;
    assert.equal(exitCode,0);assert.equal(signal,null);assert.equal(alive(app.pid),false);
    await eventually(()=>!alive(ownedServer),4000);round.appGone=true;round.serverGone=true;
    round.performanceStoreAfterQuit=await bounded(performanceStoreFiles(),2000,'own DPO DB file observation after quit').catch(error=>({unavailable:true,error:safeText(error.message)}));
    if(expectDpoStoreAbsent){assert(!round.performanceStoreAfterQuit.unavailable,'Package DPO policy cannot be verified after quit: profile observation unavailable');assert.equal(round.performanceStoreAfterQuit.files.length,0,'Package disabled-DPO policy must leave no own DPO database files after quit');}
    await eventually(async()=>{try{await readFile(path.join(profile,'server/owner.json'));return false;}catch(error){return error.code==='ENOENT';}},3000);
    round.ownerRecordRemoved=true;round.stage='complete';round.status='passed';ownedServer=undefined;app=undefined;
  }
  report.status='passed';
}catch(error){
  report.status='failed';report.error=error.message;process.exitCode=1;
  const round=report.rounds.at(-1);if(round){round.status='failed';round.witnessTail=witness?.messages.slice(-12);}
  report.failureProcess={appPid:app?.pid,exitCode:app?.exitCode,signal:app?.signalCode,alive:app?.pid?alive(app.pid):false,stderr:safeText(appStderr),stdout:appStdout};
  report.quitDiagnostics=await failureQuitDiagnostics(round).catch(error=>({error:safeText(error.message)}));
  if(activePage&&!activePage.isClosed())try {
    report.failureUi=await bounded(activePage.evaluate(()=>({visibility:document.visibilityState,focus:document.hasFocus(),metrics:window.__gpuQuitStats,save:document.querySelector('.save-status')?.textContent,
      objects:[...document.querySelectorAll('.canvas-surface .canvas-object')].map(root=>({id:root.getAttribute('data-object-id'),nodes:[...root.querySelectorAll('[data-design-node]')].map(node=>({id:node.getAttribute('data-design-node'),effectReady:node.getAttribute('data-effect-ready'),effectBusy:node.getAttribute('data-effect-busy'),pending:node.getAttribute('data-material-pending'),time:node.querySelector('.shader-effect-surface canvas')?.getAttribute('data-time'),background:getComputedStyle(node).backgroundImage.slice(0,160),text:node.textContent?.slice(0,700)}))}))})),3000,'failure UI diagnostic');
    await bounded(activePage.screenshot({path:path.join(run,'failure-canvas.png'),timeout:3000}),3500,'failure canvas capture');
  }catch(diagnostic){report.failureDiagnostic=diagnostic.message;}
}
finally {
  await slowTailCollection;await cleanup();diagnosticServer.closeAllConnections();await new Promise(resolve=>diagnosticServer.close(resolve));await rm(privateDir,{recursive:true,force:true});report.privateFixtureRemoved=true;report.finishedAt=new Date().toISOString();report.changedSources=[];
  for(const [file,sha]of Object.entries(report.sourceHashes))if(hash(await readFile(path.join(root,file)))!==sha)report.changedSources.push(file);
  report.scope=`${report.rounds.filter(round=>round.status==='passed').length}/3 normal quit rounds passed. The planned probe reuses one private local-server profile and GPU-active shared canvas. No Node inspector. Renderer CDP observes time shader/effect progress, then public Browser.close disconnects. Independent authenticated peer observes the same native client applying a new revision after detach. Only normal exact-PID AppKit quit with exit0/server-owner cleanup counts as pass; no product hook/GPU or sandbox disabling/physical input claim.`;
  report.diagnosticLimits=['Save-state and renderer unload observers send only status codes/booleans to this fixture-owned loopback receiver after CDP detach. They do not prevent unload, autoaccept dialogs, replace product methods or wait for device durability before the original quit request.', 'An after-deadline own-PID sample and renderer-CDP reattachment never turn the original 12s failure into a pass. Native modal/quit events remain unobserved without a main-process diagnostic hook.'];
  report.diagnosticLimits.push(sampleMode==='after-deadline'
    ?'No process sampling runs before the original12s normal-exit deadline. Only after a recorded failure, one1-second sample of the exact owned app allows15s for the diagnostic tool to finish symbolication; this cannot convert the original failure into a pass.'
    :'At most one slow-tail sample is triggered when the exact owned app remains alive beyond2s while its server is already gone. Sampling has observer overhead and can perturb timing; it is not a product shutdown change or a relaxed12s criterion.');
  if(build.diagnosticOnly){
    report.scope=report.scope.replace('no product hook/GPU or sandbox disabling/physical input claim','original product source/bundle unchanged; separate insertion-only diagnostic main stderr trace enabled, no GPU or sandbox disabling/physical input claim');
    report.diagnosticLimits[1]='An after-deadline own-PID sample and renderer-CDP reattachment never turn the original12s failure into a pass. This explicitly selected diagnostic repack additionally records main-process quit/save-query/native-dialog decisions as generic structured stderr; it does not modify those decisions.';
  }
  if(performanceComparison)report.diagnosticLimits.push('Only DeclarativePerformanceObserver is disabled in this explicitly opted-in comparison on the immutable original-phase diagnostic package. A small passing comparison does not establish long-run stability or authorize a canonical product flag.');
  await writeFile(path.join(run,'desktop-gpu-quit.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(`Evidence: ${path.relative(root,path.join(run,'desktop-gpu-quit.json'))}`);
}
