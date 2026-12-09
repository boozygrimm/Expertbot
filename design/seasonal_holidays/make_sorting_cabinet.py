#!/usr/bin/env python3
"""Cut the unapproved four-shelf cabinet as a separate design-only WebP.

Requires Pillow. The original mail-sorting scene is never opened for writing;
SVG places this transparent sample over it, before gifts and light layers.
"""
import argparse
import io
from pathlib import Path

from make_gift_samples import cut_green_screen


HERE = Path(__file__).resolve().parent
MASTER = HERE / "sorting_cabinet_v2_master.png"
OUTPUT = HERE / "sorting_cabinet_v2.webp"
MASTER_SIZE = (768, 1376)


def build_cutout():
    image = cut_green_screen(MASTER, expected_size=MASTER_SIZE, output_size=MASTER_SIZE)
    # Remove the very faint green-screen haze beyond the illustrated silhouette.
    alpha = image.getchannel("A").point(lambda value: 0 if value < 20 else value)
    image.putalpha(alpha)
    box = alpha.getbbox()
    if box is None:
        raise ValueError("No cabinet found in the master")
    return image.crop(box)


def encoded_cutout():
    buffer = io.BytesIO()
    build_cutout().save(buffer, format="WEBP", quality=88, method=6)
    return buffer.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compare the current WebP with this Pillow/libwebp build")
    args = parser.parse_args()
    expected = encoded_cutout()
    if args.check:
        if not OUTPUT.is_file() or OUTPUT.read_bytes() != expected:
            raise SystemExit("Cabinet cutout is stale for this Pillow/libwebp; run make_sorting_cabinet.py")
        print("Cabinet cutout matches its master for this Pillow/libwebp.")
    else:
        OUTPUT.write_bytes(expected)
        print(f"Wrote {OUTPUT.name}: {build_cutout().size}, {len(expected):,} bytes")


if __name__ == "__main__":
    main()
