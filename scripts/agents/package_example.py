#!/usr/bin/env python3
"""Build the redistributable declarative adapter example from its owned sources."""
import json
from pathlib import Path
root=Path(__file__).resolve().parents[2];folder=root/'examples/agents'
manifest={'id':'org.workanything.agent-bridge','title':'사용자 모델 어댑터 예제','packageVersion':'1.0.0','hostApiVersion':1,'schemaVersion':1,'fields':[],'objectTypes':[],'defaults':{},'dataSchema':{'type':'object','additionalProperties':True},'permissions':[],'agentAdapters':[{'id':'node-bridge','title':'개인 endpoint용 stdio bridge','transport':'stdio','entry':'stdio-bridge.mjs'},{'id':'vision-caption','title':'로컬 이미지 설명 모델의 원문→본문 제안','transport':'stdio','vision':True,'entry':'vision-caption.mjs'}],'skills':[{'id':'review','title':'선택 문맥 검토','entry':'review.md'}],'assets':[{'path':'vision-caption.mjs','mime':'text/javascript','text':(folder/'vision-caption.mjs').read_text()},{'path':'stdio-bridge.mjs','mime':'text/javascript','text':(folder/'stdio-bridge.mjs').read_text()},{'path':'review.md','mime':'text/markdown','text':(folder/'review.md').read_text()}]}
(folder/'bridge.plugin.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
