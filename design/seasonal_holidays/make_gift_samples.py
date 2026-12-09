#!/usr/bin/env python3
"""Cut the draft gifts from their green-screen masters, not game assets.

Requires Pillow (already listed in the project's requirements.txt). Run:
    python3 design/seasonal_holidays/make_gift_samples.py

These thresholds were chosen for the current masters, not all green-screen
art: review each new object and its edges on both dark and light backgrounds.
"""
from pathlib import Path

from PIL import Image, ImageChops

from gift_catalog import SAMPLES, iter_gifts, load_catalog


IDS = tuple(gift["id"] for _, gift in iter_gifts(load_catalog()) if gift["ready"])
SIZE = (192, 192)
# These two generated backgrounds are less saturated than the original set.
# A lower cutoff removes their slight green haze without recoloring the cyan
# details. Other masters keep their original cutoff and identical output.
BACKGROUND_CUTOFFS = {"val_water_pearl": 165, "val_water_mirror": 165}


def cut_green_screen(
    source: Path,
    *,
    background_cutoff: int = 185,
    expected_size: tuple[int, int] = (1024, 1024),
    output_size: tuple[int, int] = SIZE,
) -> Image.Image:
    if not 45 < background_cutoff <= 255:
        raise ValueError("background_cutoff must be between 46 and 255")
    with Image.open(source) as opened:
        image = opened.convert("RGB")
    if image.size != expected_size:
        raise ValueError(f"Unexpected master dimensions in {source}: {image.size}")

    red, green, blue = image.split()
    max_red_blue = ImageChops.lighter(red, blue)
    green_excess = ImageChops.subtract(green, max_red_blue)
    # Green background is strongly dominant; real red/bronze/blue pixels are not.
    # Keep the transition soft so thin ribbons and glass edges stay antialiased.
    alpha = green_excess.point(
        lambda value: 255 if value <= 45 else 0 if value >= background_cutoff
        else round(255 * (background_cutoff - value) / (background_cutoff - 45))
    )
    # Remove green spill only from partly transparent pixels; opaque interior
    # colors, including the globe's turquoise details, are not recolored.
    green_cap = max_red_blue.point(lambda value: min(255, value + 8))
    despilled_green = ImageChops.darker(green, green_cap)
    partial_alpha = alpha.point(lambda value: 255 if 0 < value < 255 else 0)
    clean_green = Image.composite(despilled_green, green, partial_alpha)
    result = Image.merge("RGBA", (red, clean_green, blue, alpha))
    return result.resize(output_size, Image.Resampling.LANCZOS)


def main() -> None:
    for item_id in IDS:
        master = SAMPLES / f"{item_id}_master.png"
        target = SAMPLES / f"{item_id}.webp"
        image = cut_green_screen(master, background_cutoff=BACKGROUND_CUTOFFS.get(item_id, 185))
        image.save(target, "WEBP", quality=88, method=6)
        print(f"{master.name} -> {target.name} ({target.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
