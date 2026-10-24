#!/usr/bin/env node
/** Current packaged app state + actual quit/cancel branches; native dialogs are explicitly mocked. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const stamp=new Date().toISOString().replace(/[:.]/g,'-')+'-desktop-save-guard-'+randomUUID().slice(0,8);
const run=path.join(root,'.analysis/product-runs',stamp),temporary=await mkdtemp(path.join(tmpdir(),'wa-save-guard-')),profile=path.join(temporary,'profile');
await mkdir(run,{recursive:true,mode:0o700});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),secrets=new Set();
const report={schemaVersion:1,startedAt:new Date().toISOString(),status:'running',cases:[],scope:'Actual current packaged production app and real DocumentSession pending/ACK/IndexedDB state. Quit/cancel executes the real main handler with a mocked dialog response; no native modal interaction is claimed.',limits:['Own disposable profile and local server only; no user data or OS permissions changed.','WebSocket fault gate withholds client update/auth messages; no document state, ACK, storage completion or permission response is fabricated.','Saved/dashboard predicate checks execute the exact packaged main pure functions in a separate VM against actual renderer marker data. Pending-state cancel checks execute the actual app.quit handler.','Native dialog is replaced with a recorded cancel response. This is not an OS modal UI test.','Final dashboard SDK close keeps the existing12s normal-exit boundary. A native quit tail failure is recorded independently and never converted into successful cleanup.']};
const scrub=value=>{let text=String(value);for(const secret of secrets)text=text.replaceAll(secret,'[private-fixture]');return text;};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function bounded(promise,ms,label){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('Deadline '+label)),ms))]);}finally{clearTimeout(timer);}}
async function eventually(label,test,ms=15000){const end=Date.now()+ms;while(Date.now()<end){if(await test())return;await pause(30);}throw Error('Deadline '+label);}
function alive(pid){try{process.kill(pid,0);return true;}catch(e){if(e.code==='ESRCH')return false;throw e;}}
async function step(name,action){const item={name,status:'running'},at=Date.now();report.cases.push(item);try{item.details=await bounded(action(),30000,name);item.status='passed';item.milliseconds=Date.now()-at;console.log('PASS save guard '+name);}catch(e){item.status='failed';item.error=scrub(e.message);throw e;}}
let application,page,child,base,build,member,owner,project,canvas,objectId,serverPid,holdUpdates=false,holdAuth=false,heldUpdates=0,heldAuth=[],predicate,normalClosed=false;
const dialogFile=path.join(run,'mock-dialogs.jsonl');
async function request(url,auth,method='GET',body){const r=await fetch(base+'/api'+url,{method,headers:{...(auth?{Authorization:'Bearer '+auth.token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});const result=await r.json();assert(r.ok,scrub(JSON.stringify(result)));return result;}
async function marker(){const raw=await page.locator('[data-wa-save-state]').getAttribute('data-wa-save-state');return {raw,state:JSON.parse(raw),confirm:predicate.needsSaveConfirmation(predicate.parseSaveState(raw))};}
async function dialogs(){return(await readFile(dialogFile,'utf8')).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));}
async function cancelQuit(label){const before=(await dialogs()).length,url=page.url();await application.evaluate(({app})=>app.quit());await eventually(label+' actual main dialog branch',async()=>(await dialogs()).length===before+1);assert(alive(child.pid));assert.equal(page.url(),url);return {mockDialogCalls:1,actualMainQuitRequest:true,appAliveAfterCancel:true,nativeModalTest:false};}
try{
 await step('freeze current production package and open own app',async()=>{
  let manifest=process.env.WA_SAVE_GUARD_PACKAGE_MANIFEST;
  if(!manifest)for(const folder of(await readdir(path.join(root,'apps/desktop/dist'))).sort().reverse()){const candidate=path.join(root,'apps/desktop/dist',folder,'desktop-build.json');try{await readFile(candidate);manifest=candidate;break;}catch{}}
  assert(manifest,'task desktop:package is required');build=JSON.parse(await readFile(manifest,'utf8'));report.packageManifest=path.relative(root,manifest);report.packageManifestSha256=hash(await readFile(manifest));report.build=build;
  const resources=process.platform==='darwin'?path.join(build.appPath,'Contents/Resources'):path.join(build.appPath,'resources');
  const main=await readFile(path.join(root,'apps/desktop/main.cjs'));assert.equal(hash(main),build.sources['apps/desktop/main.cjs']);report.mainSha256=hash(main);
  const source=main.toString('utf8'),start=source.indexOf('function parseSaveState('),end=source.indexOf('async function currentSaveState(');assert(start>0&&end>start);const helpers=source.slice(start,end);predicate=vm.runInNewContext(helpers+'\n({ parseSaveState, needsSaveConfirmation })');await writeFile(path.join(run,'guard-predicate-source.cjs'),helpers);
  for(const relative of['apps/web/src/App.tsx','apps/web/src/saveState.ts','apps/desktop/main.cjs','apps/desktop/tests/lifecycle.test.cjs','scripts/tests/desktop-save-guard.mjs']){const bytes=await readFile(path.join(root,relative));(report.sourceHashes??={})[relative]=hash(bytes);await mkdir(path.join(run,'sources',path.dirname(relative)),{recursive:true});await writeFile(path.join(run,'sources',relative),bytes);}
  assert((await readFile(path.join(resources,'web/index.html'),'utf8')).includes('<div id="root">'));
  const env={...process.env,WA_DESKTOP_TEST_MODE:'1',WA_DESKTOP_TEST_PROFILE:profile};for(const key of Object.keys(env))if(key.startsWith('WA_')&&!['WA_DESKTOP_TEST_MODE','WA_DESKTOP_TEST_PROFILE'].includes(key))delete env[key];delete env.ELECTRON_RUN_AS_NODE;
  application=await _electron.launch({executablePath:build.executable,args:[],env,timeout:30000});child=application.process();const actualMain=await application.evaluate(({app})=>process.getBuiltinModule('fs').readFileSync(process.getBuiltinModule('path').join(app.getAppPath(),'main.cjs'),'utf8'));assert.equal(hash(actualMain),hash(main));report.actualAsarMainSha256=hash(actualMain);page=await application.firstWindow();page.setDefaultTimeout(10000);await page.waitForURL(url=>/^http:\/\/127\.0\.0\.1:\d+\//.test(url.toString()));base=new URL(page.url()).origin;
  const record=JSON.parse(await readFile(path.join(profile,'server/owner.json'),'utf8'));assert.equal(record.endpoint,base);assert.equal(record.mode,'parent-managed');serverPid=record.pid;
  await writeFile(dialogFile,'',{flag:'wx',mode:0o600});await application.evaluate(({dialog},file)=>{dialog.showMessageBox=async(...args)=>{const options=args.at(-1);process.getBuiltinModule('fs').appendFileSync(file,JSON.stringify({message:options.message,buttons:options.buttons,response:0,mocked:true})+'\n');return {response:0,checkboxChecked:false};};},dialogFile);
  return {mainMatchesBuild:true,productionWeb:true,ownProfile:true,ownServer:true,dialogResponse:'mocked cancel'};
 });
 await step('real editor change remains pending after real permission revocation',async()=>{
  const register=async name=>{const password='Guard-'+randomUUID();secrets.add(password);const a=await request('/register',null,'POST',{name,email:randomUUID()+'@example.test',password});secrets.add(a.token);return a;};owner=await register('Guard owner');member=await register('Guard editor');project=(await request('/projects',owner,'POST',{title:'Save guard'})).project;await request(`/projects/${project.id}/members`,owner,'POST',{email:member.user.email,role:'editor'});canvas=(await request(`/projects/${project.id}/canvases`,owner,'POST',{title:'Current document'})).canvas;objectId=randomUUID();await request(`/canvases/${canvas.id}/commands`,owner,'POST',{protocolVersion:1,schemaVersion:1,idempotencyKey:randomUUID(),operations:[{type:'create',object:{id:objectId,kind:'sticky',title:'Guard original',x:20,y:20,width:220,height:160,z:0,text:'Original body',color:'#fff0b5',data:{},contentVersion:1}}]});
  await page.routeWebSocket('**/api/canvases/*/ws',socket=>{const upstream=socket.connectToServer();socket.onMessage(message=>{const value=JSON.parse(String(message));if(value.type==='update'&&holdUpdates){heldUpdates++;return;}if(value.type==='auth'&&holdAuth){heldAuth.push(()=>upstream.send(message));return;}upstream.send(message);});});await page.evaluate(auth=>localStorage.setItem('workanything.auth.v1',JSON.stringify(auth)),member);await page.goto(base+'/#canvas='+canvas.id);await eventually('initial saved document',async()=>{try{const v=await marker();return v.state.connection==='online'&&!v.state.pending&&v.state.localStored;}catch{return false;}});
  await page.getByRole('option',{name:'Guard original',exact:true}).click();holdUpdates=true;await page.getByLabel('오브젝트 이름',{exact:true}).fill('Guard locally pending');await eventually('real update waiting and device stored',async()=>{const v=await marker();return v.state.pending>0&&v.state.localStored;});assert(heldUpdates>0);await request(`/projects/${project.id}/members`,owner,'POST',{email:member.user.email,role:'none'});await eventually('real ACL denied pending',async()=>{const v=await marker();return v.state.connection==='denied'&&v.state.pending>0&&v.state.localStored;});const state=await marker();assert(state.confirm);const cancelled=await cancelQuit('denied');assert.equal(await page.getByLabel('오브젝트 이름',{exact:true}).inputValue(),'Guard locally pending');await page.screenshot({path:path.join(run,'01-denied-pending.png')});return {state:state.state,guardRequiresConfirmation:true,realAclChange:true,clientUpdatesWithheld:heldUpdates,...cancelled};
 });
 await step('reconnect while pending still requires confirmation and cancellation preserves edit',async()=>{
  holdAuth=true;await page.getByRole('button',{name:'다시 연결',exact:true}).click();await eventually('actual connecting pending',async()=>{const v=await marker();return v.state.connection==='connecting'&&v.state.pending>0&&v.state.localStored&&heldAuth.length>0;});const state=await marker();assert(state.confirm);const cancelled=await cancelQuit('connecting');assert.equal(await page.getByLabel('오브젝트 이름',{exact:true}).inputValue(),'Guard locally pending');await page.screenshot({path:path.join(run,'02-connecting-pending.png')});return {state:state.state,guardRequiresConfirmation:true,authWithheld:true,...cancelled};
 });
 await step('real server ACK and IndexedDB completion remove confirmation requirement',async()=>{
  await request(`/projects/${project.id}/members`,owner,'POST',{email:member.user.email,role:'editor'});holdUpdates=false;holdAuth=false;for(const release of heldAuth.splice(0))release();await eventually('actual persisted document',async()=>{const v=await marker();return v.state.connection==='online'&&v.state.pending===0&&v.state.localReady&&v.state.localStored&&!v.state.localError;});const state=await marker();assert.equal(state.confirm,false);const actual=await request(`/canvases/${canvas.id}`,owner);assert(JSON.stringify(actual).includes('Guard locally pending'));await page.screenshot({path:path.join(run,'03-server-and-device-saved.png')});return {state:state.state,guardRequiresConfirmation:false,predicate:'exact packaged main pure functions in separate VM',actualServerContainsLocalEdit:true};
 });
 await step('dashboard explicitly reports no current document',async()=>{
  await page.getByRole('button',{name:'문서함으로',exact:true}).click();await eventually('document-free marker',async()=>(await marker()).state.kind==='none');const state=await marker();assert.equal(state.confirm,false);await page.screenshot({path:path.join(run,'04-dashboard.png')});return {state:state.state,guardRequiresConfirmation:false,predicate:'exact packaged main pure functions in separate VM'};
 });
 await step('one final dashboard SDK close follows existing normal exit boundary',async()=>{
  const expected=(await dialogs()).length;assert.equal(expected,2);const at=Date.now();await bounded(application.close(),12000,'normal SDK close');normalClosed=true;assert.equal(child.exitCode,0);assert.equal(child.signalCode,null);assert(!alive(child.pid));await eventually('own server exits',async()=>!alive(serverPid),3000);assert.equal((await dialogs()).length,expected);return {normalExitMs:Date.now()-at,appGone:true,serverGone:true,unexpectedDialogCalls:0,nativeModalTest:false};
 });
 report.status='passed';
}catch(e){report.status='failed';report.error=scrub(e.stack??e.message);process.exitCode=1;console.error(report.error);}
finally{
 if(child&&!normalClosed&&alive(child.pid)){report.failedRunCleanup={forced:true,countedAsNormalExit:false};child.kill('SIGKILL');await bounded(once(child,'close'),3000,'own failed app cleanup').catch(()=>{});}
 if(serverPid)await eventually('own server cleanup after parent EOF',async()=>!alive(serverPid),5000).catch(()=>{if(alive(serverPid)){process.kill(serverPid,'SIGKILL');report.forcedServerCleanup=true;}});
 await rm(temporary,{recursive:true,force:true});report.privateFixtureRemoved=true;report.finishedAt=new Date().toISOString();await writeFile(path.join(run,'desktop-save-guard.json'),scrub(JSON.stringify(report,null,2))+'\n',{flag:'wx'});console.log('Evidence: '+path.relative(root,path.join(run,'desktop-save-guard.json')));
}
