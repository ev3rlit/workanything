#!/usr/bin/env python3
"""Explicit loopback-only optional inference fixture, no remote fallback."""
import argparse,json,os
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument('model',choices=['coder','general','vision']);p.add_argument('--port',type=int,default=8089);a=p.parse_args()
if not 1024<=a.port<=65535:raise SystemExit('port must be 1024..65535')
cache=ROOT/'.cache/agent-models';lock=json.loads((ROOT/'scripts/agents/local-models.lock.json').read_text());model=lock['models'][0 if a.model=='coder' else 1] if a.model!='vision' else lock['vision']['files'][0]
binary=cache/'llama.cpp-b11669/llama-b11669/llama-server'
if not binary.is_file() or not (cache/model['file']).is_file():raise SystemExit('Run task agents:vision:fetch first.' if a.model=='vision' else 'Run task agents:models:fetch first. No automatic download or fallback.')
arguments=[str(binary),'-m',str(cache/model['file']),'--host','127.0.0.1','--port',str(a.port),'--ctx-size','8192','--parallel','1','--threads','4','--no-webui','--log-disable']
if a.model=='vision' and not (cache/lock['vision']['files'][1]['file']).is_file():raise SystemExit('Vision projector missing. Run task agents:vision:fetch explicitly.')
if a.model=='vision':arguments+=['--mmproj',str(cache/lock['vision']['files'][1]['file'])]
os.execv(str(binary),arguments)
