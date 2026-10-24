#!/usr/bin/env node
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
export async function browserSourceHash(){const hash=createHash('sha256');for(const name of ['apps/browser-host/main.mjs','apps/browser-host/engine.mjs','apps/browser-host/policy.mjs','apps/browser-host/package.json','package-lock.json','deploy/browser-host/Dockerfile','deploy/browser-host/seccomp.workanything.json']){hash.update(name);hash.update(await readFile(path.join(root,name)));}return hash.digest('hex');}
async function execute(args,extra={}){const child=spawn('docker',args,{cwd:root,stdio:'inherit',env:{...process.env,...extra}});await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>code===0?resolve():reject(new Error(`docker exited ${code}`)));});}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const action=process.argv[2]??'check';
  if(action==='build')await execute(['build','--tag',process.env.WA_BROWSER_IMAGE??'workanything-browser:0.1.0','--build-arg',`WA_BROWSER_SOURCE_SHA=${await browserSourceHash()}`,'--file','deploy/browser-host/Dockerfile','.']);
  else if(action==='check')await execute(['compose','-f','deploy/compose.yml','-f','deploy/browser-host/compose.yml','config','--quiet'],{WA_BROWSER_HOST_TOKEN:'non-secret-configuration-fixture-only-32bytes',WA_BROWSER_WORKSPACE:root,WA_BROWSER_SECCOMP_PROFILE:path.join(root,'deploy/browser-host/seccomp.workanything.json')});
  else throw new Error('browser host action: build | check');
}
