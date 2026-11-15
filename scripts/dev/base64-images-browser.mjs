import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

/** Called by the Electron acceptance task; its server/browser/profile are isolated. */
export async function browserChecks(output, urls) {
  const root=process.cwd(), checks=[], failures=[];
  const listener=createServer(); listener.listen(0,'127.0.0.1'); await once(listener,'listening');
  const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
  const origin=`http://127.0.0.1:${port}`;
  const server=spawn(path.join(root,'target/debug/wa-server'),['--bind',`127.0.0.1:${port}`,'--data-dir',path.join(output,'team-server'),'--web-dir',path.join(root,'apps/web/dist')],{stdio:'ignore'});
  const browser=await chromium.launch();
  try {
    await expect.poll(async()=>{try{return (await fetch(origin+'/api/health')).ok;}catch{return false;}},{timeout:30000}).toBe(true);
    const personal=await browser.newContext(), page=await personal.newPage();
    page.on('pageerror',e=>failures.push(e.message));
    await page.goto(origin);
    await page.getByRole('button',{name:'개인 작업 이 기기',exact:true}).click();
    await page.locator('.personal-home-section-heading').getByRole('button',{name:'새 캔버스',exact:true}).click();
    await page.getByRole('button',{name:'오브젝트 더 보기',exact:true}).click();
    await page.getByRole('button',{name:'이미지',exact:true}).click();
    await page.getByRole('button',{name:'상세 속성 열기',exact:true}).click();
    const input=page.getByRole('textbox',{name:'원본 URL',exact:true});
    await input.fill(urls[0]);
    const img=page.locator('img[data-image-original]').first();
    await expect.poll(()=>img.evaluate(i=>i.complete&&i.naturalWidth===120)).toBe(true);
    const ref=await img.getAttribute('data-image-source');assert.match(ref,/^personal-asset:/);
    await input.blur();
    await page.getByRole('button',{name:'실행 취소',exact:true}).click();
    await expect.poll(()=>img.count()).toBe(0);
    await page.getByRole('button',{name:'다시 실행',exact:true}).click();
    await expect.poll(()=>img.evaluate(i=>i.complete&&i.naturalWidth===120)).toBe(true);
    await page.keyboard.press('ControlOrMeta+s');
    const title=await page.getByTitle('캔버스 이름 변경',{exact:true}).innerText();
    await page.reload();
    await page.getByRole('button',{name:'개인 작업 이 기기',exact:true}).click();
    await page.locator('.personal-recent-grid').getByRole('button',{name:title,exact:true}).click();
    await expect.poll(()=>img.evaluateAll(images=>images.some(i=>i.complete&&i.naturalWidth===120)),{timeout:30000}).toBe(true);
    assert.equal(await img.getAttribute('data-image-source'),ref);
    await page.screenshot({path:path.join(output,'browser-personal.png')});
    checks.push('실제 Chromium 개인 IndexedDB: Base64 입력·첨부 참조·undo/redo·reload 표시');
    const request=async (route,body,auth,method='POST')=>{
      const response=await fetch(origin+'/api'+route,{method,headers:{'Content-Type':'application/json',...(auth?{Authorization:`Bearer ${auth.token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
      const value=await response.json();if(!response.ok)throw Error(`${route}: ${response.status} ${JSON.stringify(value)}`);return value;
    };
    const owner=await request('/register',{email:'owner@base64.test',name:'Owner',password:'test-passphrase-2026'}), peer=await request('/register',{email:'peer@base64.test',name:'Peer',password:'test-passphrase-2026'});
    const {project}=await request('/projects',{title:'Base64 regression'},owner);
    await request(`/projects/${project.id}/members`,{email:'peer@base64.test',role:'editor'},owner);
    const {canvas}=await request(`/projects/${project.id}/canvases`,{title:'Images'},owner);
    const image=(id,url,x)=>({id,kind:'image',title:id,x,y:80,width:200,height:140,z:0,color:'#fff',contentVersion:1,text:'',data:{url}});
    const cmd={protocolVersion:1,schemaVersion:1,idempotencyKey:'browser-team',operations:[{type:'create',object:image('team-image',urls[1],40)}]};
    const result=await request(`/canvases/${canvas.id}/commands`,cmd,owner);
    const teamRef=result.objects[0].data.url;assert.match(teamRef,/^\/api\/assets\//);
    const pages=[];
    for(const auth of [owner,peer]){
      const context=await browser.newContext();const p=await context.newPage();p.on('pageerror',e=>failures.push(e.message));
      await p.goto(origin);await p.evaluate(auth=>localStorage.setItem('workanything.auth.v1',JSON.stringify(auth)),auth);
      await p.goto(`${origin}/#canvas=${canvas.id}`);await p.reload();
      await expect.poll(()=>p.locator('img[data-image-original="team-image"]').evaluateAll(imgs=>imgs.some(i=>i.complete&&i.naturalWidth===120)),{timeout:30000}).toBe(true);
      pages.push(p);
    }
    await pages[0].getByTestId('object-image').click();
    await pages[0].getByRole('button',{name:'상세 속성 열기',exact:true}).click();
    await pages[0].getByRole('textbox',{name:'원본 URL',exact:true}).fill(urls[2]);
    await expect.poll(async()=> (await request(`/canvases/${canvas.id}`,undefined,owner,'GET')).objects[0].data.url).not.toBe(teamRef);
    const changed=await request(`/canvases/${canvas.id}`,undefined,owner,'GET');
    for(const p of pages)await expect.poll(()=>p.locator('img[data-image-original="team-image"]').getAttribute('data-image-source')).toBe(changed.objects[0].data.url);
    // HTTP(S) remains a normal image source, fetched without team credentials.
    const external='https://image.base64.test/raster.png';
    for(const p of pages)await p.route(external,route=>{assert.equal(route.request().headers().authorization,undefined);return route.fulfill({contentType:'image/png',body:Buffer.from(urls[0].split(',')[1],'base64')});});
    await request(`/canvases/${canvas.id}/commands`,{...cmd,idempotencyKey:'https',operations:[{type:'create',object:image('https-image',external,300)}]},owner);
    for(const p of pages)await expect.poll(()=>p.locator('img[data-image-original="https-image"]').evaluateAll(imgs=>imgs.some(i=>i.complete&&i.naturalWidth===120))).toBe(true);
    await pages[1].screenshot({path:path.join(output,'browser-team.png')});
    checks.push('실제 Rust 서버·Chromium 두 사용자: 공통 명령 Base64 첨부 표시·GUI 변경 수렴·HTTPS 이미지 회귀/인증 미전달');
    await request(`/projects/${project.id}/members`,{email:'peer@base64.test',role:'viewer'},owner);
    const denied=await fetch(origin+`/api/canvases/${canvas.id}/commands`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${peer.token}`},body:JSON.stringify({...cmd,idempotencyKey:'denied'})});
    assert.equal(denied.status,403);
    checks.push('실제 HTTP 권한 변경 후 viewer Base64 명령 거절');
    assert.deepEqual(failures,[]);
    await writeFile(path.join(output,'browser-result.json'),JSON.stringify({ok:true,checks,failures},null,2));
    return checks;
  } catch(error) {
    let index=0;for(const context of browser.contexts())for(const page of context.pages())await page.screenshot({path:path.join(output,`browser-failure-${index++}.png`)}).catch(()=>{});
    await writeFile(path.join(output,'browser-result.json'),JSON.stringify({ok:false,checks,failures,error:String(error)},null,2));
    throw error;
  } finally {await browser.close();server.kill('SIGTERM');await once(server,'exit');}
}
