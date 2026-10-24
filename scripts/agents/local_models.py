#!/usr/bin/env python3
"""Fetch two pinned, optional Apache-2.0 test models. Never called by app/runtime."""
import argparse,hashlib,json,os,platform,tarfile,urllib.request
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
CACHE=ROOT/'.cache/agent-models'
LOCK=ROOT/'scripts/agents/local-models.lock.json'
def request(url):
    return urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'WorkAnything-local-validation'}),timeout=60)
def sha(path):
    h=hashlib.sha256()
    with path.open('rb') as f:
        for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
    return h.hexdigest()
def fetch(url,target,expected):
    if target.exists():
        if sha(target)!=expected:raise RuntimeError('Existing file hash mismatch; preserved: '+str(target))
        print('VERIFIED',target.name,flush=True);return
    temp=target.with_suffix(target.suffix+'.part')
    with request(url) as src,temp.open('wb') as out:
        while b:=src.read(1024*1024):out.write(b)
    if sha(temp)!=expected:raise RuntimeError('Downloaded hash mismatch: '+target.name)
    temp.rename(target);print('FETCHED',target.name,target.stat().st_size,flush=True)
def main():
    if platform.system()!='Darwin' or platform.machine()!='arm64':raise RuntimeError('This pinned binary fixture is macOS arm64 only. Use your existing compatible inference service on other hosts.')
    CACHE.mkdir(parents=True,exist_ok=True)
    parser=argparse.ArgumentParser();parser.add_argument('--vision',action='store_true');args=parser.parse_args()
    lock=json.loads(LOCK.read_text())
    binary=lock['inference']
    archive=CACHE/binary['file'];fetch(binary['url'],archive,binary['sha256'])
    target=CACHE/'llama.cpp-b11669'
    if not target.exists():
        target.mkdir()
        with tarfile.open(archive) as tar:tar.extractall(target,filter='data')
    fetch(binary['licenseUrl'],CACHE/'llama-LICENSE',binary['licenseSha256'])
    for model in ([] if args.vision else lock['models']):
        fetch(model['url'],CACHE/model['file'],model['sha256'])
        fetch(model['licenseUrl'],CACHE/(model['id'].split('/')[-1]+'-LICENSE'),model['licenseSha256'])
    if args.vision:
        vision=lock['vision']
        for entry in vision['files']:fetch(entry['url'],CACHE/entry['file'],entry['sha256'])
        fetch(vision['licenseUrl'],CACHE/'SmolVLM-256M-MODEL-CARD.md',vision['licenseSha256'])
    print(json.dumps({'verified':True,'cache':str(CACHE),'models':[lock['vision']['id']] if args.vision else [m['id'] for m in lock['models']]}))
if __name__=='__main__':main()
