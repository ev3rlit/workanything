#!/usr/bin/env python3
"""Reproduce real photo CPU output and retain alpha diagnostics, without a server."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
from datetime import datetime,timezone

ROOT=Path(__file__).resolve().parents[2]
profile=json.loads((ROOT/".cache/media/cpu-profile.json").read_text(encoding="utf-8"))
output=ROOT/".analysis/media-fixtures"/datetime.now(timezone.utc).strftime("diagnostic-%Y%m%dT%H%M%S")
output.mkdir(parents=True)
source=output/"astronaut.png"
subprocess.run([profile["command"],str(ROOT/"scripts/media/photo.py"),"--output",str(source)],check=True,stdout=subprocess.DEVNULL)
request={"protocolVersion":1,"operation":"remove-background","inputPath":str(source),"outputPath":str(output/"removed.png"),"prompt":"","options":{"maxDimension":512,"colorMode":"color"}}
environment={key:value for key,value in os.environ.items() if not key.startswith("WA_")}
environment.update(profile["env"])
result=subprocess.run([profile["command"],*profile["args"]],input=json.dumps(request),text=True,capture_output=True,env=environment,timeout=90,check=True)
analysis='''import json,sys,numpy as np
from PIL import Image
a=np.asarray(Image.open(sys.argv[1]).convert("RGBA"))[:,:,3]
print(json.dumps({"shape":list(a.shape),"min":int(a.min()),"max":int(a.max()),"histogram":np.bincount(a.ravel(),minlength=256).tolist(),"quantiles":np.quantile(a,[0,.1,.25,.5,.75,.9,.99,1]).tolist(),"probes":{str((x,y)):int(a[y,x]) for x,y in [(256,100),(256,200),(200,300),(40,40),(480,40),(480,300)]}}))'''
diagnostics=json.loads(subprocess.check_output([profile["command"],"-c",analysis,str(output/"removed.png")],text=True))
diagnostics.update({"output":str(output.relative_to(ROOT)),"tool":json.loads(result.stdout),"sourceSha256":hashlib.sha256(source.read_bytes()).hexdigest(),"outputSha256":hashlib.sha256((output/"removed.png").read_bytes()).hexdigest()})
(output/"diagnostics.json").write_text(json.dumps(diagnostics,indent=2)+"\n",encoding="utf-8")
print(json.dumps(diagnostics))
