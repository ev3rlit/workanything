import { _electron as electron, expect } from '@playwright/test';
import { preview } from 'vite';
import { mkdir, writeFile, readFile, copyFile, chmod } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { browserChecks } from './base64-images-browser.mjs';
const run = promisify(execFile), root = process.cwd();
const output = path.join(root,'.analysis/base64-images',String(Date.now()));
await mkdir(output,{recursive:true});
const checks=[], errors=[];
const evidencePaths=['target/debug/wa-server','target/debug/wa','apps/web/dist/.workanything-build.json','crates/wa-server/src/image_input.rs','crates/wa-server/src/personal_owner.rs','crates/wa-server/src/project_files.rs','crates/wa-server/src/store.rs','apps/web/src/imageInput.ts','apps/web/src/document.ts','apps/web/src/content.tsx'];
const build=Object.fromEntries(await Promise.all(evidencePaths.map(async file=>[file,createHash('sha256').update(await readFile(path.join(root,file))).digest('hex')])));
const web = await preview({root:path.join(root,'apps/web'),configFile:path.join(root,'apps/web/vite.config.ts'),preview:{host:'127.0.0.1',port:0}});
let app,page;
const launch = async profile => {
  app = await electron.launch({args:[path.join(root,'apps/desktop/main.cjs')],env:{...process.env,WA_DESKTOP_DEV_URL:web.resolvedUrls.local[0],WA_DESKTOP_DEV_PROFILE:profile,WA_DESKTOP_TEST_MODE:'1'}});
  page = await app.firstWindow(); page.setDefaultTimeout(30000);
  page.on('pageerror',e=>errors.push(e.message));
  await expect(page.getByRole('heading',{name:'프로젝트',exact:true})).toBeVisible({timeout:60000});
};
const call = (action,payload={})=>page.evaluate(({action,payload})=>window.workanythingPersonal.call(action,payload),{action,payload});
const choose = file=>app.evaluate(({dialog},file)=>{
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
  dialog.showSaveDialog=async()=>({canceled:false,filePath:file});
},file);
const add = async name=>{await page.locator('summary[aria-label="프로젝트 추가"]').first().click();await page.getByRole('button',{name,exact:true}).click();};
const record = async file=>(await call('listProjectFiles')).find(r=>r.path===file);
const context=(canvas,session)=>call('readDocument',{id:canvas,projectSession:session});
const command=(key,operations,revision)=>({protocolVersion:1,schemaVersion:1,idempotencyKey:key,expectedRevision:revision,operations});
const object=(id,url,x)=>({id,kind:'image',title:id,x,y:60,width:200,height:140,z:0,color:'#ffffff',contentVersion:1,text:'',data:{url,imageSize:{sourceUrl:url,width:120,height:80},imageView:{namespace:'workanything.image-view.v1',sourceUrl:url,sourceWidth:120,sourceHeight:80,crop:{x:0,y:0,width:1,height:1}}}});
const shown = async ids=>{for(const id of ids) await expect.poll(()=>page.locator(`img[data-image-original="${id}"]`).evaluateAll(imgs=>imgs.some(i=>i.complete&&i.naturalWidth>0)),{timeout:30000}).toBe(true);};
const closeSaved = async()=>{
  await expect.poll(()=>page.evaluate(()=>{
    const markers=[...document.querySelectorAll('[data-wa-save-state]')].filter(e=>!e.closest('[hidden]'));
    if(markers.length!==1)return false;
    const s=JSON.parse(markers[0].getAttribute('data-wa-save-state'));
    return s.kind==='none'||(s.localReady&&s.localStored&&!s.localError&&s.pending===0);
  }),{timeout:30000}).toBe(true);
  await app.close();app=null;
};
const openCanvas = async title=>{
  await page.locator('.personal-recent-grid button').filter({hasText:title}).first().click();
  await expect(page.locator('.canvas-surface')).toBeVisible();
};
try {
  const profile=path.join(output,'profile'), file=path.join(output,'images.wa');
  await launch(profile); await choose(file); await add('새 프로젝트 파일…');
  await expect(page.locator('.canvas-surface')).toBeVisible();
  const active=await record(file), workspace=await call('readPersonalWorkspace',{projectSession:active.session}), canvas=workspace.canvases[0].id;
  const urls=await page.evaluate(()=>['image/png','image/jpeg','image/webp'].map((type,i)=>{
    const c=document.createElement('canvas'); c.width=120;c.height=80; const g=c.getContext('2d');g.fillStyle=['#dc6041','#2c8766','#366ee7'][i];g.fillRect(0,0,120,80);g.fillStyle='#ffffff';g.font='bold 18px sans-serif';g.fillText(type.split('/')[1],14,46);return c.toDataURL(type);
  }));
  const ids=['PNG','JPEG','WebP'];
  const request=command('base64-cli',urls.map((url,i)=>({type:'create',object:object(ids[i],url,40+i*230)})),(await context(canvas,active.session)).revision);
  const input=path.join(output,'command.json'); await writeFile(input,JSON.stringify(request));
  const args=['--local-owner',path.join(profile,'server'),'--personal-secret-file',path.join(profile,'personal-owner.key'),'--project-file',file,'apply','--canvas',canvas,'--input',input];
  await run(path.join(root,'target/debug/wa'),args,{maxBuffer:4*1024*1024});
  await run(path.join(root,'target/debug/wa'),args,{maxBuffer:4*1024*1024});
  await shown(ids);
  let saved=await context(canvas,active.session);
  assert(!JSON.stringify(saved.objects).includes('data:image'));
  assert.equal((await call('listPersonalAssets',{canvasId:canvas,projectSession:active.session})).length,3);
  assert.equal(saved.objects.length,3);
  await page.screenshot({path:path.join(output,'cli-images.png')});
  checks.push('실제 CLI apply PNG/JPEG/WebP → .wa 첨부·크롭/치수 참조 정규화 → Electron 표시; 동일 명령 재시도 중복 없음');
  // Actual inspector input: selecting a visible image and changing its source.
  await page.getByTestId('object-image').filter({has:page.locator('img[data-image-original="PNG"]')}).click();
  const sourceInput=page.getByRole('textbox',{name:'원본 URL',exact:true});
  if(!await sourceInput.isVisible()) {
    const inspector=page.getByRole('button',{name:/속성|인스펙터/}).first();
    if(await inspector.count()) await inspector.click();
  }
  await expect(sourceInput).toBeVisible();
  const previous=saved.objects.find(o=>o.id==='PNG').data.url;
  await sourceInput.fill(urls[1]);
  await expect.poll(async()=> (await context(canvas,active.session)).objects.find(o=>o.id==='PNG').data.url).not.toBe(previous);
  await shown(['PNG']);
  saved=await context(canvas,active.session);
  assert(!JSON.stringify(saved.objects).includes('data:image'));
  const valid=saved.objects.find(o=>o.id==='PNG').data.url;
  await sourceInput.fill('data:image/png;base64,%%%');
  await expect(page.getByText('손상된 이미지 Base64입니다.',{exact:true})).toBeVisible();
  assert.equal((await context(canvas,active.session)).objects.find(o=>o.id==='PNG').data.url,valid);
  checks.push('실제 Electron 속성 입력 → 첨부 저장 후 적용; 손상 Base64 거부와 이전 참조 보존');
  // A supported snapshot copy has the same IDs, but another session authority.
  await choose(path.join(output,'copy.wa'));
  const copied=await call('saveProjectAs',{session:active.session});
  const extra=command(randomUUID(),[{type:'create',object:object('copy-only',urls[2],40)}]);
  await call('command',{id:canvas,command:extra,projectSession:copied.session});
  const extraRef=(await context(canvas,copied.session)).objects.find(o=>o.id==='copy-only').data.url;
  await assert.rejects(()=>call('readPersonalAsset',{url:extraRef,projectSession:active.session}));
  assert(!(await context(canvas,active.session)).objects.some(o=>o.id==='copy-only'));
  checks.push('같은 프로젝트/캔버스 ID 사본의 명령·첨부 세션 격리');
  await closeSaved();
  const moved=path.join(output,'moved','only.wa');await mkdir(path.dirname(moved));await copyFile(file,moved);
  await launch(path.join(output,'fresh-profile'));await choose(moved);await add('프로젝트 파일 열기…');
  const reopened=await record(moved);await openCanvas(workspace.canvases[0].title);await shown(ids);
  assert.equal((await call('listPersonalAssets',{canvasId:canvas,projectSession:reopened.session})).length,4);
  await page.screenshot({path:path.join(output,'fresh-profile.png')});
  checks.push('앱 종료 → .wa 하나를 새 디렉터리로 복사 → 새 프로필에서 이미지 3개 표시·내장 첨부 4개 보존');
  await closeSaved();
  // Optional user source is inspected only through a read-only SQLite backup.
  const original=process.env.WA_BASE64_LEGACY_FILE;
  if(original) {
    const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
    const before=hash(await readFile(original)), legacy=path.join(output,'legacy-readonly.wa');
    await run('sqlite3',['-readonly',original,`.backup '${legacy.replaceAll("'","''")}'`]);
    await chmod(legacy,0o444);const copyHash=hash(await readFile(legacy));
    await launch(path.join(output,'legacy-profile'));await choose(legacy);await add('프로젝트 파일 열기…');
    const rec=await record(legacy);assert(rec.readOnly);
    const ws=await call('readPersonalWorkspace',{projectSession:rec.session});
    const target=ws.canvases.find(c=>c.id==='97c26a37-2170-44d8-a89a-b50c856f4a1a')??ws.canvases[0];
    const source=await context(target.id,rec.session), images=source.objects.filter(o=>o.kind==='image');
    await openCanvas(target.title);
    // Reveal each image: culling can keep offscreen images out of the DOM.
    for(const image of images) {
      await expect.poll(async()=>{
        await page.evaluate(id=>window.dispatchEvent(new CustomEvent('workanything:reveal-object',{detail:{id}})),image.id);
        return page.locator(`img[data-image-original="${image.id}"]`).evaluateAll(imgs=>imgs.some(i=>i.complete&&i.naturalWidth>0));
      },{timeout:30000}).toBe(true);
    }
    assert.equal((await context(target.id,rec.session)).state,source.state);
    await assert.rejects(()=>call('command',{id:target.id,command:command('readonly',[{type:'create',object:object('denied',urls[0],0)}]),projectSession:rec.session}));
    await page.screenshot({path:path.join(output,'legacy-readonly.png')});
    await closeSaved();
    assert.equal(hash(await readFile(original)),before);assert.equal(hash(await readFile(legacy)),copyHash);
    checks.push(`기존 Base64 ${images.length}개 실제 디코딩·읽기 전용 표시; 문서 state·사본·사용자 원본 SHA-256 불변; 쓰기 거부`);
  }
  assert.deepEqual(errors,[]);
  checks.push(...await browserChecks(output,urls));
  await writeFile(path.join(output,'result.json'),JSON.stringify({ok:true,checks,errors,build,web:web.resolvedUrls.local[0],platform:process.platform,arch:process.arch,node:process.version},null,2));
  console.log(JSON.stringify({output,checks},null,2));
} catch(error) {
  await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
  await writeFile(path.join(output,'result.json'),JSON.stringify({ok:false,checks,errors,error:String(error)},null,2));
  console.error(output);throw error;
} finally {
  // Failure cleanup is limited to this task's disposable Electron process.
  if(app)await app.evaluate(({app})=>app.exit(1)).catch(()=>{});
  await new Promise(resolve=>web.httpServer.close(resolve));
}
