#!/usr/bin/env python3
"""Embed the prototype's local images for an isolated, portable HTML preview.

Run after rendering the cabinet layout and gallery, or pass --check to detect
a stale preview. The background, WebPs and editable index.html are not modified.
"""
import argparse
import base64
import re

from gift_catalog import ROOT, iter_gifts, load_catalog


SOURCE = ROOT / "index.html"
OUTPUT = ROOT / "valentine_preview_standalone.html"
IMAGE_REFERENCE = re.compile(
    r'(?P<prefix><(?:img|image)\b[^>]*?\b(?:src|href)=")(?P<path>[^"]+)(?P<suffix>")',
    flags=re.IGNORECASE,
)


def build_standalone(source):
    expected = {
        "valentine_mail_sorting_concept.png",
        "sorting_cabinet_v2.webp",
        "sorting_cabinet_velvet.webp",
        "sorting_cabinet_pillow.webp",
    }
    expected.update(
        f"samples/{gift['id']}.webp"
        for _, gift in iter_gifts(load_catalog()) if gift["ready"]
    )
    references = {match["path"] for match in IMAGE_REFERENCE.finditer(source)}
    if references != expected:
        raise ValueError(f"Image references differ from catalog: {references ^ expected}")
    cache = {}

    def replace(match):
        relative = match["path"]
        if relative not in cache:
            path = (ROOT / relative).resolve()
            if ROOT not in path.parents or not path.is_file():
                raise ValueError(f"Not a local preview image: {relative}")
            mime = {".png": "image/png", ".webp": "image/webp"}.get(path.suffix)
            if not mime:
                raise ValueError(f"Unexpected image type: {relative}")
            encoded = base64.b64encode(path.read_bytes()).decode("ascii")
            cache[relative] = f"data:{mime};base64,{encoded}"
        return match["prefix"] + cache[relative] + match["suffix"]

    return IMAGE_REFERENCE.sub(replace, source)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="check without modifying the preview")
    args = parser.parse_args()
    generated = build_standalone(SOURCE.read_text(encoding="utf-8"))
    if args.check:
        if not OUTPUT.is_file() or OUTPUT.read_text(encoding="utf-8") != generated:
            raise SystemExit("Standalone preview is stale; run make_standalone_preview.py")
        print("Standalone preview matches the source and image files.")
    else:
        OUTPUT.write_text(generated, encoding="utf-8")
        print(f"Wrote {OUTPUT.name} ({OUTPUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
