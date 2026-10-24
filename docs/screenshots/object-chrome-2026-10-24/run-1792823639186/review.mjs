import { chromium, expect } from '/Users/danghamo/Documents/gituhb/workanything/node_modules/@playwright/test/index.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
const base = 'http://127.0.0.1:54824';
const out = '/Users/danghamo/Documents/gituhb/workanything/docs/screenshots/object-chrome-2026-10-24/run-'+Date.now();
await mkdir(out, {recursive:true});
const browser = await chromium.launch({headless:true});
const context = await browser.newContext({viewport:{width:1440,height:1000}});
const page = await context.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const results = [];
const password='Chrome-review-2026!';
async function api(method,path,data,token) {
 const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(data?{body:JSON.stringify(data)}:{})});
 const text=await r.text();
 if(!r.ok)throw new Error(`${method} ${path}: ${r.status} ${text}`);
 return text?JSON.parse(text):null;
}
const stamp=Date.now();
const auth=await api('POST','/api/register',{name:'검토자',email:`chrome-${stamp}@review.test`,password});
const peerAuth=await api('POST','/api/register',{name:'동료',email:`peer-${stamp}@review.test`,password});
const {project}=await api('POST','/api/projects',{title:'오브젝트 제목 바 제거'},auth.token);
const {canvas}=await api('POST',`/api/projects/${project.id}/canvases`,{title:'콘텐츠 중심 캔버스'},auth.token);
await api('POST',`/api/projects/${project.id}/members`,{email:peerAuth.user.email,role:'editor'},auth.token);
const objects = [
 {id:'note',kind:'sticky',title:'포스트잇',text:'다음 배포 전에\n내용과 일정을 확인합니다.',x:100,y:160,width:240,height:200,color:'#fff1a8',z:1,data:{}},
 {id:'diagram',kind:'mermaid',title:'Mermaid',text:'flowchart LR\n  A[아이디어] --> B[검토]\n  B --> C[완료]',x:390,y:160,width:400,height:230,color:'#fff',z:2,data:{}},
 {id:'terminal',kind:'terminal',title:'터미널',text:'',x:100,y:450,width:500,height:300,color:'#fff',z:3,data:{}},
 {id:'label',kind:'text',title:'텍스트',text:'콘텐츠가 바로 보이는 작업 공간',x:100,y:100,width:650,height:50,color:'#fff',z:4,data:{}},
 {id:'group',kind:'section',title:'기획 영역',text:'',x:70,y:140,width:750,height:650,color:'#fff',z:0,data:{}},
].map(o=>({...o,contentVersion:1}));
async function command(ops) {return api('POST',`/api/canvases/${canvas.id}/commands`,{protocolVersion:1,schemaVersion:1,idempotencyKey:crypto.randomUUID(),operations:ops},auth.token);}
async function read() {return api('GET',`/api/canvases/${canvas.id}`,null,auth.token);}
await command(objects.map(object=>({type:'create',object})));
const root=id=>page.locator(`[data-object-id="${id}"]`);
async function open(p,a) {
 await p.goto(base);
 await p.evaluate(a=>localStorage.setItem('workanything.auth.v1',JSON.stringify(a)),a);
 await p.goto(`${base}/#canvas=${canvas.id}`);
 await p.reload();
 await expect(p.locator('.save-status:visible')).toContainText(/서버에 저장됨|팀 서버에 동기화됨/);
 await p.getByRole('button',{name:'모두 보기',exact:true}).click();
}
async function select(id) {
 const title=(await read()).objects.find(o=>o.id===id).title;
 await page.getByRole('listbox',{name:'캔버스 오브젝트',exact:true}).getByRole('option',{name:title,exact:true}).click();
}
try {
 await open(page,auth);
 await expect(root('diagram').locator('svg')).toBeVisible();
 await expect(page.locator('.object-title')).toHaveCount(0);
 for (const o of objects) {
  await expect(root(o.id)).toHaveAttribute('aria-label',o.title);
  const size=await root(o.id).evaluate(el=>{const outer=el.getBoundingClientRect(),body=el.querySelector('.object-body').getBoundingClientRect();return {outer:outer.height,body:body.height,top:body.top-outer.top};});
  if(o.kind!=='section')expect(size.top).toBeLessThan(2);
 }
 results.push('5종 공통 제목 행·상단 여백 제거·접근성 이름 유지');
 await page.locator('.canvas-surface:visible').click({position:{x:20,y:350}});
 await page.screenshot({path:out+'/01-content.png'});
 await select('note');
 const before=(await read()).objects.find(o=>o.id==='note');
 const snap=page.locator('.canvas-surface:visible button[title="8px 그리드 스냅"]');
 if(await snap.getAttribute('aria-pressed')==='true')await snap.click();
 const scale=await page.locator('.canvas-surface:visible .canvas-world').evaluate(el=>Number(el.style.transform.match(/scale\(([^)]+)\)/)[1]));
 const handle=await page.locator('[data-move-object-id="note"]').boundingBox();
 await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);
 await page.mouse.down();
 await page.mouse.move(handle.x+handle.width/2+40*scale,handle.y+handle.height/2+32*scale,{steps:6});
 await page.mouse.up();
 await expect.poll(async()=>Math.round((await read()).objects.find(o=>o.id==='note').x)).toBe(before.x+40);
 await page.getByRole('button',{name:'실행 취소',exact:true}).click();
 await expect.poll(async()=>(await read()).objects.find(o=>o.id==='note').x).toBe(before.x);
 results.push('선택 이동 손잡이 실제 드래그·undo');
 await root('note').dblclick({position:{x:70,y:60}});
 const editor=root('note').locator('.cm-content[contenteditable=true]');
 await expect(editor).toBeVisible();
 await editor.fill('제목 바 없이 바로 본문 편집');
 await page.keyboard.press('Escape');
 await expect.poll(async()=>(await read()).objects.find(o=>o.id==='note').text).toBe('제목 바 없이 바로 본문 편집');
 await page.getByRole('button',{name:'잠그기',exact:true}).click();
 await expect(root('note').locator('.object-lock')).toHaveText('잠금');
 await expect(page.locator('[data-move-object-id="note"]')).toHaveCount(0);
 await page.screenshot({path:out+'/02-lock.png'});
 await page.getByRole('button',{name:'잠금 해제',exact:true}).click();
 const resize=await root('note').locator('.resize-handle').boundingBox();
 const beforeResize=(await read()).objects.find(o=>o.id==='note');
 await page.mouse.move(resize.x+resize.width/2,resize.y+resize.height/2);
 await page.mouse.down();
 await page.mouse.move(resize.x+resize.width/2+24*scale,resize.y+resize.height/2+16*scale,{steps:6});
 await page.mouse.up();
 await expect.poll(async()=>(await read()).objects.find(o=>o.id==='note').width).toBe(beforeResize.width+24);
 await page.getByRole('button',{name:'실행 취소',exact:true}).click();
 await expect.poll(async()=>(await read()).objects.find(o=>o.id==='note').width).toBe(beforeResize.width);
 results.push('크기 조절 실제 드래그·undo');
 results.push('본문 더블클릭·입력 저장·잠금 표시·잠금 중 이동 손잡이 없음');
 const peerContext=await browser.newContext({viewport:{width:1440,height:1000}});
 const peer=await peerContext.newPage();
 await open(peer,peerAuth);
 await peer.getByRole('option',{name:'Mermaid',exact:true}).click();
 await expect(root('diagram').locator('.peer-selection-label')).toContainText('동료');
 await page.screenshot({path:out+'/03-peer.png'});
 const bodyBox=await root('diagram').locator('.object-body').boundingBox(),statusBox=await root('diagram').locator('.object-status').boundingBox();
 expect(statusBox.y+statusBox.height).toBeLessThan(bodyBox.y);
 results.push('실제 두 참여자 선택 상태가 본문 바깥에 표시');
 await peerContext.close();
 await page.reload();
 await expect(page.locator('.save-status:visible')).toContainText(/서버에 저장됨|팀 서버에 동기화됨/);
 await expect(root('note')).toContainText('제목 바 없이 바로 본문 편집');
 await expect(root('note')).toHaveAttribute('aria-label','포스트잇');
 results.push('새로고침 후 본문·이름 보존');
 await command([{type:'patch',id:'note',changes:{parentId:'group'}}]);
 await select('group');
 const groupBefore=(await read()).objects.find(o=>o.id==='group'),noteBefore=(await read()).objects.find(o=>o.id==='note');
 const groupHandle=await page.locator('[data-move-object-id="group"]').boundingBox();
 const groupScale=await page.locator('.canvas-surface:visible .canvas-world').evaluate(el=>Number(el.style.transform.match(/scale\(([^)]+)\)/)[1]));
 await page.mouse.move(groupHandle.x+groupHandle.width/2,groupHandle.y+groupHandle.height/2);
 await page.mouse.down();
 await page.mouse.move(groupHandle.x+groupHandle.width/2+32*groupScale,groupHandle.y+groupHandle.height/2+24*groupScale,{steps:6});
 await page.mouse.up();
 await expect.poll(async()=>(await read()).objects.find(o=>o.id==='group').x).toBe(groupBefore.x+32);
 await expect.poll(async()=>(await read()).objects.find(o=>o.id==='note').x).toBe(noteBefore.x+32);
 await page.getByRole('button',{name:'실행 취소',exact:true}).click();
 await expect.poll(async()=>(await read()).objects.find(o=>o.id==='note').x).toBe(noteBefore.x);
 results.push('섹션 이동 손잡이로 자식 포함 이동·undo');
 await page.setViewportSize({width:1024,height:768});
 await page.getByRole('button',{name:'모두 보기',exact:true}).click();
 await page.screenshot({path:out+'/04-compact.png'});
 expect(errors).toEqual([]);
 await writeFile(out+'/result.json',JSON.stringify({status:'passed',base,viewport:[1440,1000],checks:results,errors,limits:['Chromium 웹 검증; Electron 재패키징·실제 PTY·Windows 미실행']},null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({status:'passed',checks:results,output:out}));
} catch(e) {
 await page.screenshot({path:out+'/failure.png'}).catch(()=>{});
 console.error(e);
 process.exitCode=1;
} finally {await browser.close();}
