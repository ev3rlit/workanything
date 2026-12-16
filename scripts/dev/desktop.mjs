#!/usr/bin/env node
/** Build a native app from existing product artifacts; never copy reference/Pen sources. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { packager } from '@electron/packager'
import { chromium } from 'playwright'
import { validateWebBuild } from '../../apps/web/build-ready.mjs'
import { buildSolstice } from './solstice-build.mjs'
import { desktopPackageConfiguration, manifestExecutable, recordDesktopManifest } from './desktop-package-config.mjs'

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),APP=path.join(ROOT,'apps/desktop'),OUTPUT=path.join(APP,'dist'),require=createRequire(import.meta.url)
const electron=require('electron/package.json').version,packagerVersion=JSON.parse(await readFile(path.join(ROOT,'node_modules/@electron/packager/package.json'),'utf8')).version
const sha=data=>createHash('sha256').update(data).digest('hex')
async function command(binary,args,options={}){const child=spawn(binary,args,{cwd:ROOT,stdio:'inherit',...options});await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>code===0?resolve():reject(new Error(`${path.basename(binary)} exited ${code}`)));});}
async function latest(){const entries=await readdir(OUTPUT);for(const name of entries.sort().reverse()){try{return JSON.parse(await readFile(path.join(OUTPUT,name,'desktop-build.json'),'utf8'));}catch{}}throw new Error('먼저 task desktop:package를 실행하세요.');}
async function packageApp(){
  const packageBytes=await readFile(path.join(APP,'package.json')),configuration=desktopPackageConfiguration(JSON.parse(packageBytes.toString('utf8')),process.env)
  const profile=process.env.WA_DESKTOP_BINARY_PROFILE??'release';assert(['release','debug'].includes(profile),'Rust binary profile must be release or debug')
  const stamp=`${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID().slice(0,8)}`,out=path.join(OUTPUT,stamp),stage=await mkdtemp(path.join(tmpdir(),'workanything-package-'))
  await mkdir(out,{recursive:true});const source=path.join(stage,'app'),resources=path.join(stage,'resources'),bin=path.join(resources,'bin');await mkdir(source);await mkdir(bin,{recursive:true})
  const hashes={},webHashes={};
  try{
    try{await stat(path.join(ROOT,'node_modules/electron/dist/LICENSES.chromium.html'));}catch{await command(process.execPath,[path.join(ROOT,'node_modules/electron/install.js')],{env:{...process.env,electron_config_cache:path.join(ROOT,'.cache/electron')}});}
    const names=['package.json','main.cjs','ade-tools.cjs','updates.cjs','local-projects.cjs','project-files.cjs','project-history.cjs','html-input.cjs','policy.cjs','gateway.cjs','device-relay.cjs','development.cjs','progressive-stream.cjs','personal-preload.cjs','settings-preload.cjs','settings.html','settings.js','settings.css','icon.svg']
    const solstice=buildSolstice()
    if(solstice){
      names.push('solstice.cjs','solstice-preload.cjs')
      const file=path.join(bin,'solstice.node')
      await copyFile(solstice,file)
      hashes['bin/solstice.node']=sha(await readFile(file))
    }
    for(const name of names){const bytes=name==='package.json'?packageBytes:await readFile(path.join(APP,name));await writeFile(path.join(source,name),name==='package.json'?JSON.stringify(configuration.stagedPackage,null,2)+'\n':bytes);hashes[`apps/desktop/${name}`]=sha(bytes);}
    for(const base of ['wa-server','wa']){const name=base+(process.platform==='win32'?'.exe':''),original=path.join(ROOT,'target',profile,name),destination=path.join(bin,name);await copyFile(original,destination);await chmod(destination,(await stat(original)).mode&0o777);hashes[`target/${profile}/${name}`]=sha(await readFile(destination));}
    const sourceWeb=await validateWebBuild(path.join(ROOT,'apps/web/dist'));
    await cp(path.join(ROOT,'apps/web/dist'),path.join(resources,'web'),{recursive:true,errorOnExist:true,force:false});
    const frozenWeb=await validateWebBuild(path.join(resources,'web')),sourceAfter=await validateWebBuild(path.join(ROOT,'apps/web/dist'));
    assert.equal(frozenWeb.sha256,sourceWeb.sha256,'웹 복사 도중 빌드가 변경되었습니다.');assert.equal(sourceAfter.sha256,sourceWeb.sha256,'웹 빌드가 동시에 실행되었습니다. 완료 후 다시 패키징하세요.');
    await cp(path.join(ROOT,'skills'),path.join(resources,'skills'),{recursive:true});
    const walk=async directory=>{for(const entry of await readdir(directory,{withFileTypes:true})){const file=path.join(directory,entry.name);if(entry.isDirectory())await walk(file);else if(entry.isFile())webHashes[path.relative(path.join(resources,'web'),file)]={bytes:(await stat(file)).size,sha256:sha(await readFile(file))};}};await walk(path.join(resources,'web'));
    const notices=path.join(resources,'notices');await mkdir(notices);await copyFile(path.join(ROOT,'node_modules/electron/LICENSE'),path.join(notices,'Electron-LICENSE'));await copyFile(path.join(ROOT,'node_modules/electron/dist/LICENSES.chromium.html'),path.join(notices,'LICENSES.chromium.html'));await copyFile(path.join(ROOT,'node_modules/@electron/packager/LICENSE'),path.join(notices,'Packager-LICENSE'));
    if(await stat(path.join(ROOT,'deploy/notices')).then(value=>value.isDirectory()).catch(()=>false))await cp(path.join(ROOT,'deploy/notices'),path.join(notices,'deploy'),{recursive:true,errorOnExist:true,force:false});
    const iconset=path.join(stage,'workanything.iconset');await mkdir(iconset);const svg=await readFile(path.join(APP,'icon.svg'),'utf8'),browser=await chromium.launch({headless:true});
    try{const page=await browser.newPage({viewport:{width:1024,height:1024},deviceScaleFactor:1});await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${svg}`);for(const size of [16,32,128,256,512])for(const scale of [1,2]){await page.setViewportSize({width:size*scale,height:size*scale});await page.screenshot({path:path.join(iconset,`icon_${size}x${size}${scale===2?'@2x':''}.png`),omitBackground:true});}}finally{await browser.close();}
    await copyFile(path.join(iconset,'icon_512x512@2x.png'),path.join(resources,'icon.png'));let icon;
    if(process.platform==='darwin'){icon=path.join(stage,'workanything.icns');await command('iconutil',['-c','icns','-o',icon,iconset]);}
    const paths=await packager({dir:source,name:'WorkAnything',productName:'WorkAnything',appBundleId:'dev.workanything.desktop',appVersion:configuration.version,platform:process.platform,arch:process.arch,electronVersion:electron,out,overwrite:false,asar:true,prune:false,icon,extraResource:[bin,path.join(resources,'web'),path.join(resources,'skills'),notices,path.join(resources,'icon.png')],download:{cacheRoot:path.join(ROOT,'.cache/electron')},extendInfo:process.platform==='darwin'?{NSHighResolutionCapable:true,LSMinimumSystemVersion:'13.0',CFBundleDocumentTypes:[{CFBundleTypeName:'WorkAnything Project',CFBundleTypeRole:'Editor',LSHandlerRank:'Owner',CFBundleTypeExtensions:['wa']}]}:undefined});
    const bundle=process.platform==='darwin'?path.join(paths[0],'WorkAnything.app'):paths[0],executable=manifestExecutable(bundle,process.platform);
    assert((await stat(executable)).isFile(),'완성된 앱 실행파일을 찾을 수 없습니다.');
    if(process.platform==='darwin'){await command('codesign',['--force','--deep','--sign','-',bundle]);await command('codesign',['--verify','--deep','--strict',bundle]);}
    const manifest={schemaVersion:1,version:configuration.version,builtAt:new Date().toISOString(),platform:process.platform,arch:process.arch,electron,packager:packagerVersion,rustProfile:profile,runtimePolicy:{declarativePerformanceObserver:process.platform==='darwin'?'disabled-on-macos':'platform-default'},appPath:bundle,executable,localSignature:process.platform==='darwin'?'adhoc':'not-applicable',sources:hashes,web:webHashes,limits:['Only this host platform/architecture was packaged. No publication, notarization or installer distribution.','A local ad-hoc signature is not Apple Developer ID notarization.'],};
    await recordDesktopManifest(manifest,path.join(out,'desktop-build.json'),configuration.manifestPath);console.log(`App: ${bundle}`);console.log(`Manifest: ${path.join(out,'desktop-build.json')}`);if(configuration.manifestPath)console.log(`Release manifest: ${configuration.manifestPath}`);
  }finally{await rm(stage,{recursive:true,force:true});}
}
const action=process.argv[2]??'package';if(action==='package')await packageApp();else if(action==='run'){const build=await latest();await command(build.executable,[]);}else if(action==='latest'){console.log(JSON.stringify(await latest(),null,2));}else if(action==='test'){await command(process.execPath,['--test',...(await readdir(path.join(APP,'tests'))).filter(name=>name.endsWith('.test.cjs')).map(name=>path.join(APP,'tests',name))]);}else throw new Error(`알 수 없는 데스크톱 작업: ${action}`)
