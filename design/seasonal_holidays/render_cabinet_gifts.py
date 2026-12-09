#!/usr/bin/env python3
"""Lay out the 20 draft gifts on the four-shelf cabinet in the design preview."""
import argparse
from html import escape

from gift_catalog import ROOT, load_catalog


INDEX = ROOT / "index.html"
START = "            <!-- BEGIN GENERATED SHELF GIFTS -->"
END = "            <!-- END GENERATED SHELF GIFTS -->"
# Coordinates use the original 1152×2064 scene; rows correspond to the
# individual shelf baselines in the separately overlaid cabinet image.
BASELINES = (1117, 1321, 1504, 1706)
LEFT = 320
PITCH = 112
ICON = 110
# Lower the illustrations slightly onto the cushion. The bird has a larger
# transparent bottom margin; named objects have additional adjustments at
# the user's request. All coordinates are scene units, not display pixels.
GIFT_TOP_ABOVE_BASELINE = 115
GIFT_Y_ADJUST = {
    "val_fire_rose": 8,
    "val_air_balloon": 7,
    "val_air_bird": 10,
    "val_air_kite": 15,
    "val_earth_bouquet": 8,
    "val_water_mirror": 8,
}
# Three highlights per shelf, positioned on reflective details. Their phases
# are staggered so several can be noticed on a phone without flashing together.
# Values are (x, y, animation delay) relative to the 110×110 gift image.
GLINTS = {
    "val_fire_rose": (62, 34, -2.4),
    "val_fire_clockwork": (75, 32, -6.0),
    "val_fire_chocolates": (72, 38, -0.6),
    "val_air_balloon": (39, 18, -5.4),
    "val_air_bird": (65, 35, -1.2),
    "val_air_compass": (70, 40, -4.2),
    "val_earth_bouquet": (45, 35, -3.0),
    "val_earth_ring": (48, 51, 0.0),
    "val_earth_cookies": (52, 32, -6.6),
    "val_water_pearl": (36, 41, -1.8),
    "val_water_globe": (68, 86, -4.8),
    "val_water_mirror": (82, 22, -3.6),
}
# Broad, gently breathing light behind two gifts per shelf. Their staggered
# phases make the glow visible at phone scale without moving the artwork.
GIFT_AURAS = {
    "val_fire_lantern": 0.0,
    "val_fire_chocolates": -2.4,
    "val_air_balloon": -0.6,
    "val_air_compass": -3.6,
    "val_earth_bouquet": -1.2,
    "val_earth_ring": -4.2,
    "val_water_pearl": -1.8,
    "val_water_mirror": -3.0,
}


def markup():
    regions = load_catalog()
    if any(not gift["ready"] for region in regions for gift in region["gifts"]):
        raise ValueError("The 20-gift cabinet preview requires all 20 samples")
    lines = [START]
    for row, region in enumerate(regions):
        for col, gift in enumerate(region["gifts"]):
            # The first shelf slopes very slightly down to the right.
            baseline = BASELINES[row] + (col * 3 if row == 0 else 0)
            left = LEFT + col * PITCH
            name, region_name = escape(gift["name_ru"], quote=True), escape(region["name_ru"], quote=True)
            gift_id = escape(gift["id"], quote=True)
            gift_y = baseline - GIFT_TOP_ABOVE_BASELINE + GIFT_Y_ADJUST.get(gift["id"], 0)
            lines.extend([
                f'              <g class="shelf-item" role="button" tabindex="0" aria-pressed="false" aria-label="Посмотреть: {region_name}, {name}" data-gift-id="{gift_id}" data-name="{name}" data-region="{region_name}" data-selected="false">',
                f'                <rect class="shelf-hit" x="{left}" y="{baseline - 170}" width="{PITCH}" height="180" rx="6"/>',
            ])
            if gift["id"] in GIFT_AURAS:
                delay = GIFT_AURAS[gift["id"]]
                lines.append(
                    f'                <ellipse class="gift-aura" cx="{left + 56}" cy="{gift_y + 50}" rx="62" ry="59" '
                    f'fill="url(#gift-aura-gradient)" style="--aura-delay:{delay:.1f}s" pointer-events="none" aria-hidden="true"/>'
                )
            lines.extend([
                f'                <use class="gift-cushion" href="#pillow-shape" x="{left + 4}" y="{baseline - 34}" pointer-events="none" aria-hidden="true"/>',
                f'                <image class="gift-icon" href="samples/{gift_id}.webp" x="{left + 1}" y="{gift_y}" width="{ICON}" height="{ICON}" pointer-events="none"/>',
            ])
            if gift["id"] in GLINTS:
                x, y, delay = GLINTS[gift["id"]]
                lines.append(
                    f'                <use class="gift-glint" href="#sparkle-shape" x="{left + 1 + x}" y="{gift_y + y}" '
                    f'data-shelf="{row + 1}" style="--glint-delay:{delay:.1f}s" pointer-events="none" aria-hidden="true"/>'
                )
            lines.append('              </g>')
    lines.append(END)
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    source = INDEX.read_text(encoding="utf-8")
    if source.count(START) != 1 or source.count(END) != 1:
        raise ValueError("Expected exactly one shelf-gift marker pair")
    before, rest = source.split(START, 1)
    _, after = rest.split(END, 1)
    rendered = before + markup() + after
    if args.check:
        if rendered != source:
            raise SystemExit("Shelf gifts are stale; run render_cabinet_gifts.py")
        print("Cabinet gift layout matches the catalog.")
    else:
        INDEX.write_text(rendered, encoding="utf-8")
        print("Updated cabinet gift layout in index.html.")


if __name__ == "__main__":
    main()
