#!/usr/bin/env python3
"""Build the isolated pilot/mech concept page with inline image resources."""
import argparse
import base64
import re
from pathlib import Path


HERE = Path(__file__).resolve().parent
SOURCE = HERE / "index.html"
OUTPUT = HERE / "valentine_post_collection_standalone.html"
EXPECTED = {
    "samples/val_pilot_card_drop.webp",
    "samples/val_mech_decoration.webp",
    "samples/quartermaster_valentine_composite.webp",
    "references/quartermaster_portrait.webp",
    "references/thief_earth_special_13.webp",
    "references/mech_rogue.webp",
    "references/mech_adventurer.webp",
}
IMAGE_REFERENCE = re.compile(r'(?P<prefix><img\b[^>]*?\bsrc=")(?P<path>[^"]+)(?P<suffix>")', re.I)


def build(source: str) -> str:
    paths = {match["path"] for match in IMAGE_REFERENCE.finditer(source)}
    if paths != EXPECTED:
        raise ValueError(f"Unexpected image references: {paths ^ EXPECTED}")
    cache = {}

    def replace(match):
        relative = match["path"]
        if relative not in cache:
            path = (HERE / relative).resolve()
            if HERE not in path.parents or not path.is_file() or path.suffix != ".webp":
                raise ValueError(f"Not a local preview image: {relative}")
            cache[relative] = "data:image/webp;base64," + base64.b64encode(path.read_bytes()).decode("ascii")
        return match["prefix"] + cache[relative] + match["suffix"]

    return IMAGE_REFERENCE.sub(replace, source)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    expected = build(SOURCE.read_text(encoding="utf-8"))
    if args.check:
        if not OUTPUT.is_file() or OUTPUT.read_text(encoding="utf-8") != expected:
            raise SystemExit("Standalone preview is stale; run make_standalone.py")
        print("Post-collection preview matches all sources.")
    else:
        OUTPUT.write_text(expected, encoding="utf-8")
        print(f"Wrote {OUTPUT.name} ({OUTPUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
