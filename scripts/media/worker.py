#!/usr/bin/env python3
"""Private stdin/file protocol. Optional CPU tools; no server or automatic model download."""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import sys

MAX_PIXELS = 16_000_000
MODEL_MD5 = "8e83ca70e441ab06c318d82300c84806"


def main():
    request = json.loads(sys.stdin.buffer.read(65537))
    if request.get("protocolVersion") != 1:
        raise ValueError("protocol")
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    source, output = Path(request["inputPath"]), Path(request["outputPath"])
    with Image.open(source) as original:
        if original.width > 8192 or original.height > 8192 or original.width * original.height > MAX_PIXELS:
            raise ValueError("dimension limit")
        original.load()
        image = original.convert("RGBA")
    image.thumbnail((request["options"]["maxDimension"],) * 2)
    operation = request["operation"]
    if operation == "remove-background":
        model = Path(os.environ["U2NET_HOME"]) / "u2netp.onnx"
        # Do not let rembg choose its default model or download a missing/replaced model.
        if not model.is_file() or hashlib.md5(model.read_bytes()).hexdigest() != MODEL_MD5:
            raise ValueError("explicit u2netp setup required")
        from rembg import new_session, remove
        session = new_session("u2netp", providers=["CPUExecutionProvider"])
        result = remove(image, session=session)
        result.save(output, format="PNG")
        metadata = {"mime": "image/png", "engine": "rembg-2.0.80/u2netp/cpu"}
    elif operation == "vectorize":
        import vtracer
        # The library owns segmentation, color clustering and curve fitting.
        raster = output.parent / "trace-input.png"
        image.save(raster, format="PNG")
        vtracer.convert_image_to_svg_py(str(raster), str(output),
            colormode=request["options"]["colorMode"], hierarchical="stacked",
            mode="spline", filter_speckle=4, color_precision=6,
            layer_difference=16, corner_threshold=60, length_threshold=4.0,
            max_iterations=10, splice_threshold=45, path_precision=3)
        metadata = {"mime": "image/svg+xml", "engine": "vtracer-0.6.12/cpu"}
    else:
        raise ValueError("operation")
    print(json.dumps(metadata), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # Tool stderr never becomes a document, server log, or shared error string.
        print("선택한 로컬 미디어 도구를 완료하지 못했습니다.", file=sys.stderr)
        sys.exit(1)
