#!/usr/bin/env python3
"""Make separate velvet-back and cushion assets for the design-only cabinet.

The eight masks apply only to the back panels of sorting_cabinet_v2_master.png;
its brass structure, shelves, lamps, and the original hangar are not repainted.
The cushion is one reusable asset; each gift receives its own instance in SVG.
Requires Pillow. The masks and crop are specific to this cabinet master.
"""
import argparse
import io
from PIL import Image, ImageDraw, ImageFilter, ImageOps

from make_gift_samples import cut_green_screen
from make_sorting_cabinet import HERE, MASTER, MASTER_SIZE


VELVET_MASTER = HERE / "sorting_cabinet_black_velvet_master.png"
PILLOW_MASTER = HERE / "sorting_cabinet_pillow_master.png"
VELVET_OUTPUT = HERE / "sorting_cabinet_velvet.webp"
PILLOW_OUTPUT = HERE / "sorting_cabinet_pillow.webp"
FABRIC_SIZE = (1408, 768)
PILLOW_SIZE = (416, 168)
# Crop of the transparent cabinet within its 768×1376 source. Check it before
# rendering: a changed cabinet would invalidate the matching panel masks.
CABINET_CROP = (17, 84, 752, 1302)
# Left and right recessed panels on each shelf, in the cabinet master's
# coordinates. Deliberately omit the center and side framing and all lamps.
PANELS = (
    (
        ((191, 196), (365, 203), (365, 359), (160, 352), (160, 265), (164, 241), (173, 220)),
        ((383, 204), (607, 213), (607, 373), (383, 360)),
    ),
    (
        ((182, 442), (365, 447), (365, 610), (158, 608), (158, 474), (165, 456)),
        ((383, 449), (607, 453), (607, 614), (383, 611)),
    ),
    (
        ((187, 673), (365, 670), (365, 826), (158, 826), (158, 710), (167, 692)),
        ((383, 671), (607, 670), (607, 823), (383, 826)),
    ),
    (
        ((202, 900), (365, 898), (365, 1054), (158, 1066), (158, 955), (166, 938), (181, 918)),
        ((383, 901), (607, 897), (607, 1041), (383, 1053)),
    ),
)


def build_velvet():
    with Image.open(MASTER) as cabinet:
        if cabinet.size != MASTER_SIZE:
            raise ValueError("The velvet masks need the original cabinet dimensions")
    cutout = cut_green_screen(MASTER, expected_size=MASTER_SIZE, output_size=MASTER_SIZE)
    alpha = cutout.getchannel("A").point(lambda value: 0 if value < 20 else value)
    if alpha.getbbox() != CABINET_CROP:
        raise ValueError("The cabinet cutout changed; recheck the panel masks and crop")
    with Image.open(VELVET_MASTER) as opened:
        if opened.size != FABRIC_SIZE:
            raise ValueError("Unexpected velvet source size")
        # Desaturate the warm source so it reads as black velvet, not brown.
        # A small median filter suppresses isolated chroma-like specks while
        # retaining the cloth folds and the directional nap.
        texture = opened.convert("L").filter(ImageFilter.MedianFilter(3))

    layer = Image.new("RGBA", MASTER_SIZE, (0, 0, 0, 0))
    for row, polygons in enumerate(PANELS):
        mask = Image.new("L", MASTER_SIZE, 0)
        draw = ImageDraw.Draw(mask)
        for polygon in polygons:
            draw.polygon(polygon, fill=255)
        mask = mask.filter(ImageFilter.GaussianBlur(.65))
        box = mask.getbbox()
        if box is None:
            raise ValueError("Empty velvet panel mask")
        # Reuse the fabric with a slightly different crop/reflection per shelf
        # so all four pieces do not have identical folds.
        fabric = ImageOps.mirror(texture) if row % 2 else texture
        offset = (row * 43) % 160
        fabric = fabric.crop((offset, 15 + row * 16, 1408 - (160 - offset), 740 - row * 16))
        fabric = fabric.resize((box[2] - box[0], box[3] - box[1]), Image.Resampling.LANCZOS)
        fabric = fabric.point(lambda value: min(255, round(value * .95) + 2))
        warm_red = fabric.point(lambda value: min(255, value + 2))
        warm_green = fabric.point(lambda value: min(255, value + 1))
        tile = Image.merge("RGBA", (warm_red, warm_green, fabric, mask.crop(box)))
        layer.alpha_composite(tile, (box[0], box[1]))
    return layer.crop(CABINET_CROP)


def build_pillow():
    # The generated green is less saturated than the gift masters; a 115
    # cutoff removes the green without cutting the burgundy and gold fabric.
    image = cut_green_screen(PILLOW_MASTER, background_cutoff=115, expected_size=FABRIC_SIZE, output_size=FABRIC_SIZE)
    box = image.getchannel("A").getbbox()
    if box is None:
        raise ValueError("No cushion found in the master")
    left, top, right, bottom = box
    margin = 6
    crop = (max(0, left - margin), max(0, top - margin),
            min(image.width, right + margin), min(image.height, bottom + margin))
    return image.crop(crop).resize(PILLOW_SIZE, Image.Resampling.LANCZOS)


def encode(image):
    buffer = io.BytesIO()
    image.save(buffer, "WEBP", quality=90, method=6)
    return buffer.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compare outputs with this Pillow/libwebp build")
    args = parser.parse_args()
    outputs = ((VELVET_OUTPUT, build_velvet()), (PILLOW_OUTPUT, build_pillow()))
    for path, image in outputs:
        data = encode(image)
        if args.check:
            if not path.is_file() or path.read_bytes() != data:
                raise SystemExit(f"{path.name} is stale for this Pillow/libwebp; run make_cabinet_velvet.py")
            print(f"{path.name} matches its master and masks.")
        else:
            path.write_bytes(data)
            print(f"Wrote {path.name}: {image.size}, {len(data):,} bytes")


if __name__ == "__main__":
    main()
