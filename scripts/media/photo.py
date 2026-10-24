#!/usr/bin/env python3
"""Export scikit-image's real NASA astronaut photograph (public domain)."""
import argparse
import hashlib
import json
from pathlib import Path
from PIL import Image
from skimage import data

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument("--output",type=Path,required=True)
args=parser.parse_args()
if args.output.exists():
    raise ValueError("existing photograph preserved")
Image.fromarray(data.astronaut()).save(args.output,format="PNG")
print(json.dumps({"sha256":hashlib.sha256(args.output.read_bytes()).hexdigest(),"width":512,"height":512,"source":"https://scikit-image.org/docs/stable/api/skimage.data#skimage.data.astronaut","copyright":"NASA photograph, public domain; Eileen Collins"}))
