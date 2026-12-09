#!/usr/bin/env python3
"""Build design-only valentine/mech samples without changing game assets.

Pillow is required. Reuses the existing, master-specific green-screen cutout.
The sample portrait is a full 420px composite: only the generated heart pin's
small shoulder area is copied onto the original portrait, preserving its face.
"""
from pathlib import Path
import shutil
import sys

from PIL import Image, ImageDraw, ImageFilter


HERE = Path(__file__).resolve().parent
HOLIDAYS = HERE.parent
REPO = HOLIDAYS.parent.parent
SAMPLES = HERE / "samples"
REFERENCES = HERE / "references"
sys.path.insert(0, str(HOLIDAYS))
from make_gift_samples import cut_green_screen  # noqa: E402


ICONS = ("val_pilot_card_drop", "val_mech_decoration")
GAME_REFS = {
    "quartermaster_portrait.webp": "miniapp_preview/assets/pilots/quartermaster_portrait.webp",
    "thief_earth_special_13.webp": "miniapp_preview/assets/monsters/earth_special_13.webp",
    "mech_rogue.webp": "miniapp_preview/assets/mech_rogue.webp",
    "mech_adventurer.webp": "miniapp_preview/assets/mech_adventurer.webp",
}


def make_portrait(original: Path, candidate: Path) -> Image.Image:
    with Image.open(original) as image:
        base = image.convert("RGB")
    with Image.open(candidate) as image:
        edited = image.convert("RGB").resize(base.size, Image.Resampling.LANCZOS)
    if base.size != (420, 420):
        raise ValueError(f"Unexpected pilot portrait dimensions: {base.size}")

    # Copy only the generated pin and its immediate, softly blended shoulder.
    # The face, monocle, helmet and the rest of the decoded original stay pixel-exact.
    mask = Image.new("L", base.size, 0)
    ImageDraw.Draw(mask).ellipse((300, 344, 325, 369), fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(1.5))
    return Image.composite(edited, base, mask)


def main():
    SAMPLES.mkdir(parents=True, exist_ok=True)
    REFERENCES.mkdir(parents=True, exist_ok=True)
    for name, game_path in GAME_REFS.items():
        source, destination = REPO / game_path, REFERENCES / name
        shutil.copyfile(source, destination)
        print(f"Copied design reference: {destination.name}")
    for item_id in ICONS:
        output = SAMPLES / f"{item_id}.webp"
        cut_green_screen(SAMPLES / f"{item_id}_master.png").save(
            output, "WEBP", quality=88, method=6
        )
        print(f"Created {output.name} ({output.stat().st_size} bytes)")
    portrait = make_portrait(
        REPO / GAME_REFS["quartermaster_portrait.webp"],
        SAMPLES / "quartermaster_valentine_candidate.png",
    )
    portrait.save(SAMPLES / "quartermaster_valentine_composite.png")
    portrait.save(SAMPLES / "quartermaster_valentine_composite.webp", "WEBP", lossless=True, method=6)
    print("Created lossless 420×420 composite portrait")


if __name__ == "__main__":
    main()
