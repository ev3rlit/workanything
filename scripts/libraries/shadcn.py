#!/usr/bin/env python3
"""Pinned MIT shadcn source -> editable canvas definitions. Never executes upstream code."""
from pathlib import Path
import argparse
import hashlib
import json
import re
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
COMMIT = "ba1503c64472b82256d9de95e2e62c5901a38e8b"
UPSTREAM = "https://raw.githubusercontent.com/shadcn-ui/ui/" + COMMIT + "/"
SOURCE = ROOT / "apps/web/public/libraries/shadcn-source" / COMMIT
OUTPUT = ROOT / "apps/web/public/libraries/shadcn-new-york-v4.json"
CATALOG = ROOT / "apps/web/public/libraries/catalog.json"
LOCK = ROOT / "scripts/libraries/shadcn.sources.json"
FILES = ["LICENSE.md", "apps/v4/app/globals.css", *[f"apps/v4/registry/new-york-v4/ui/{name}.tsx" for name in ["button", "badge", "card", "input"]]]

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def fetch():
    records = {}
    for file in FILES:
        request = urllib.request.Request(UPSTREAM + file, headers={"User-Agent": "WorkAnything-source-audit"})
        with urllib.request.urlopen(request, timeout=30) as response:
            raw = response.read(2_000_001)
        if len(raw) > 2_000_000:
            raise ValueError("Source exceeds 2 MB")
        target = SOURCE / file
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            if target.read_bytes() != raw:
                raise ValueError(f"Existing source differs; preserve and investigate: {target}")
        else:
            target.write_bytes(raw)
        records[file] = {"sha256": sha(raw), "bytes": len(raw), "url": UPSTREAM + file}
    value = {"schemaVersion": 1, "commit": COMMIT, "source": "https://github.com/shadcn-ui/ui", "license": "MIT", "files": records}
    if LOCK.exists() and json.loads(LOCK.read_text()) != value:
        raise ValueError("Existing lock differs; no implicit update")
    if not LOCK.exists():
        LOCK.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
    print("Pinned source downloaded; no upstream code executed.")

def verify_sources():
    lock = json.loads(LOCK.read_text(encoding="utf-8"))
    if lock["commit"] != COMMIT or set(lock["files"]) != set(FILES):
        raise ValueError("Source lock mismatch")
    for file in FILES:
        raw = (SOURCE / file).read_bytes()
        if sha(raw) != lock["files"][file]["sha256"]:
            raise ValueError(f"Source hash mismatch: {file}")
    license_text = (SOURCE / "LICENSE.md").read_text(encoding="utf-8")
    if "MIT License" not in license_text or "Copyright (c) 2023 shadcn" not in license_text:
        raise ValueError("Source license must be reviewed")
    return lock, license_text

def build():
    lock, license_text = verify_sources()
    css = (SOURCE / "apps/v4/app/globals.css").read_text(encoding="utf-8")
    def tokens(selector):
        match = re.search(re.escape(selector) + r"\s*\{([^}]+)\}", css)
        if not match:
            raise ValueError("Theme source changed")
        return dict(re.findall(r"--([\w-]+)\s*:\s*([^;]+);", match[1]))
    light, dark = tokens(":root"), tokens(".dark")
    for name, expected in {"button": ["h-9 px-4 py-2", "bg-primary text-primary-foreground"], "input": ["h-9 w-full", "border-input"], "card": ["flex flex-col gap-6 rounded-xl", "px-6"], "badge": ["rounded-full", "px-2 py-0.5 text-xs"]}.items():
        source = (SOURCE / f"apps/v4/registry/new-york-v4/ui/{name}.tsx").read_text()
        if any(value not in source for value in expected):
            raise ValueError(f"Upstream {name} classes changed; review conversion")
    objects = []
    def obj(id, kind, title, width=200, height=80, data=None, text="", parent=None, x=0, y=0):
        value = {"id": "shadcn."+id, "kind": kind, "title": title, "text": text, "x": x, "y": y, "width": width, "height": height, "z": len(objects), "color": "transparent", "contentVersion": 1, "data": data or {}}
        if parent:
            value["parentId"] = "shadcn." + parent
        objects.append(value)
        return value
    roles = ["background", "foreground", "primary", "primary-foreground", "secondary", "secondary-foreground", "card", "card-foreground", "muted-foreground", "destructive", "border", "input"]
    for role in roles:
        obj("token."+role, "variable", role, data={"variable": {"name": role, "type": "color", "value": light[role], "values": {"dark": {"id": "dark", "order": 0, "when": {"mode": "dark"}, "value": dark[role]}}}, "cssToken": {"name": "--"+role}})
    obj("theme", "theme", "light / dark", data={"theme": {"axes": {"mode": ["light", "dark"]}, "selected": {"mode": "light"}}})
    def binding(role):
        return "shadcn.token." + role
    def component(id, title, width, height, background, radius, layout=None, stroke=None):
        design = {"radius": radius, "bindings": {"color": binding(background)}, "layout": layout or {"direction": "none"}}
        if stroke:
            design["stroke"] = {"color": light[stroke], "width": 1, "align": "inside"}
            design["bindings"]["design.stroke.color"] = binding(stroke)
        return obj(id,"component",title,width,height,{"component":{},"design":design,"sourceRef":{"provider":"shadcn/ui","commit":COMMIT,"component":title}})
    def label(id,parent,text,foreground,width,height=20,size=14,weight=500,x=0,y=0):
        return obj(id,"text",text,width,height,{"design":{"typography":{"family":"sans-serif","size":size,"weight":weight,"lineHeight":1.4},"bindings":{"design.foreground":binding(foreground)}}},text,parent,x,y)
    for variant,background,foreground,stroke in [("default","primary","primary-foreground",None),("secondary","secondary","secondary-foreground",None),("outline","background","foreground","border"),("destructive","destructive","primary-foreground",None)]:
        id="button."+variant
        component(id,"Button / "+variant,100,36,background,6,{"direction":"horizontal","gap":8,"padding":[8,16,8,16],"align":"center","justify":"center"},stroke)
        label(id+".label",id,"Button",foreground,68,20)
    for variant,background,foreground in [("default","primary","primary-foreground"),("secondary","secondary","secondary-foreground")]:
        id="badge."+variant
        component(id,"Badge / "+variant,72,24,background,999,{"direction":"horizontal","gap":4,"padding":[2,8,2,8],"align":"center","justify":"center"})
        label(id+".label",id,"Badge",foreground,56,18,12)
    component("input","Input / default",260,36,"background",6,stroke="input")
    label("input.placeholder","input","Email","muted-foreground",232,20,14,400,12,8)
    component("card","Card / default",320,260,"card",12,stroke="border")
    label("card.title","card","Card title","card-foreground",272,24,18,600,24,24)
    label("card.description","card","Card description","muted-foreground",272,40,14,400,24,56)
    label("card.content","card","Your content","card-foreground",272,64,14,400,24,112)
    obj("card.action","instance","Card action",100,36,{"instance":{"sourceId":"shadcn.button.default"}},parent="card",x=24,y=200)
    return {"format":"workanything.library.v1","title":"shadcn-ui","revision":COMMIT,"objects":objects,"provenance":{"name":"shadcn/ui new-york-v4","url":"https://github.com/shadcn-ui/ui/tree/"+COMMIT,"version":COMMIT,"license":"MIT","notice":license_text,"sourceFiles":lock["files"],"conversion":"Editable design definitions derived from the pinned component classes and official light/dark tokens. Nominal sample content boxes; no React event handlers, focus/hover/disabled interactions, responsive breakpoints, asChild, or icon asset redistribution. Original source and MIT notice accompany the package."}}

def main():
    parser=argparse.ArgumentParser();parser.add_argument("action",choices=["fetch","build","verify"]);args=parser.parse_args()
    if args.action=="fetch":
        fetch();return
    output=(json.dumps(build(),ensure_ascii=False,indent=2)+"\n").encode()
    catalog={"schemaVersion":1,"libraries":[{"id":"shadcn-ui","title":"shadcn/ui","status":"available","version":COMMIT,"license":"MIT","source":"https://github.com/shadcn-ui/ui/tree/"+COMMIT,"package":"/libraries/shadcn-new-york-v4.json","sha256":sha(output),"scope":"new-york-v4의 Button 4종·Badge 2종·Card·Input 디자인 정의, light/dark 변수. React 이벤트·focus/hover·asChild·반응형 동작은 포함하지 않습니다."},*[{"id":id,"title":title,"status":"needs-source","scope":"동명 프로젝트가 있어 원본·버전·재배포 조건 확인이 필요합니다. 특정 프로젝트로 임의 대체하지 않았습니다."} for id,title in [("solaris","Solaris"),("halo-ui","Halo UI"),("nitro","Nitro")]]]}
    catalog_bytes=(json.dumps(catalog,ensure_ascii=False,indent=2)+"\n").encode()
    if args.action=="build":
        OUTPUT.parent.mkdir(parents=True,exist_ok=True);OUTPUT.write_bytes(output);CATALOG.write_bytes(catalog_bytes);print(f"Built {OUTPUT.relative_to(ROOT)} ({len(output)} bytes)")
    else:
        if OUTPUT.read_bytes()!=output:
            raise ValueError("Generated library differs from reviewed pinned source")
        if CATALOG.read_bytes()!=catalog_bytes:
            raise ValueError("Catalog provenance or integrity differs")
        print("PASS: pinned source/license and reproducible editable package; browser integration is a separate test.")

if __name__=="__main__":
    main()
