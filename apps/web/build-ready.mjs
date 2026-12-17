/** A package must consume one complete web build, never a live directory mid-rebuild. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile,readdir,rename,writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const MARKER='.workanything-build.json';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function offlineShell(directory) {
  const manifest=JSON.parse(await readFile(path.join(directory,'.vite/manifest.json'),'utf8'));
  const visited=new Set(),assets=new Set();
  const visit=key=>{
    if(visited.has(key))return;visited.add(key);
    const item=manifest[key];assert(item,`정적 모듈이 manifest에 없습니다: ${key}`);
    for(const file of [item.file,...(item.css??[]),...(item.assets??[])]) {
      assert(file.startsWith('assets/')&&!file.split('/').includes('..'),'잘못된 shell asset 경로');assets.add('/'+file);
    }
    for(const dependency of [...(item.imports??[]),...(item.dynamicImports??[])])visit(dependency);
  };
  for(const [key,item]of Object.entries(manifest))if(item.isEntry)visit(key);
  // Vite emits the compiler as a standalone worker outside the page import
  // graph. A level opened offline still needs to compile its project sources.
  const compiler=(await readdir(path.join(directory,'assets'))).filter(name=>/^compile\.worker-[\w-]+\.js$/.test(name));
  assert.equal(compiler.length,1,'레벨 소스 컴파일러가 하나 필요합니다.');
  assets.add('/assets/'+compiler[0]);
  assert(assets.size>0,'앱 entry가 없습니다');
  let bytes=0;for(const file of assets)bytes+=(await readFile(path.join(directory,file.slice(1)))).length;
  const shell={version:sha(await readFile(path.join(directory,'index.html'))).slice(0,24),assets:[...assets].sort(),bytes};
  const source=await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)),'public/sw.js'),'utf8');
  assert(source.includes('/* WORKANYTHING_SHELL */ null'),'shell 삽입 위치가 없습니다');
  await writeFile(path.join(directory,'sw.js'),source.replace('/* WORKANYTHING_SHELL */ null',JSON.stringify(shell)));
  await writeFile(path.join(directory,'offline-shell.json'),JSON.stringify(shell)+'\n');
}
export async function validateWebBuild(directory){
  const raw=await readFile(path.join(directory,MARKER),'utf8').catch(()=>{throw new Error('완료된 웹 빌드가 없습니다. task build 또는 task build:release를 먼저 실행하세요.');}),manifest=JSON.parse(raw);
  assert.equal(manifest.schemaVersion,1);assert(manifest.files['index.html'],'웹 index.html이 없습니다.');
  const actual=[];
  const walk=async folder=>{for(const entry of await readdir(folder,{withFileTypes:true})){const file=path.join(folder,entry.name);if(entry.isDirectory())await walk(file);else {assert(entry.isFile(),'웹 빌드에는 일반 파일만 허용합니다.');const relative=path.relative(directory,file).split(path.sep).join('/');if(relative!==MARKER)actual.push(relative);}}};
  await walk(directory);
  assert.deepEqual(actual.sort(),Object.keys(manifest.files).sort(),'웹 빌드의 파일 목록이 변경됨');
  for(const [relative,entry]of Object.entries(manifest.files)){assert(!path.isAbsolute(relative)&&!relative.split(/[\\/]/).includes('..'),'잘못된 웹 build manifest 경로');const data=await readFile(path.join(directory,relative));assert.equal(data.length,entry.bytes,`웹 빌드가 변경됨: ${relative}`);assert.equal(sha(data),entry.sha256,`웹 빌드가 변경됨: ${relative}`);}
  return {manifest,sha256:sha(raw)};
}
async function ready(directory){const files={};const walk=async folder=>{for(const entry of await readdir(folder,{withFileTypes:true})){const file=path.join(folder,entry.name);if(entry.isDirectory())await walk(file);else if(entry.isFile()&&![MARKER,MARKER+'.new'].includes(entry.name)){const bytes=await readFile(file);files[path.relative(directory,file).split(path.sep).join('/') ]={bytes:bytes.length,sha256:sha(bytes)};}}};await walk(directory);assert(files['index.html'],'웹 빌드에 index.html이 없습니다.');const temporary=path.join(directory,MARKER+'.new');await writeFile(temporary,JSON.stringify({schemaVersion:1,builtAt:new Date().toISOString(),files})+'\n',{flag:'wx'});await rename(temporary,path.join(directory,MARKER));await validateWebBuild(directory);}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const directory=path.join(path.dirname(fileURLToPath(import.meta.url)),'dist');
  await offlineShell(directory);
  await ready(directory);
}
