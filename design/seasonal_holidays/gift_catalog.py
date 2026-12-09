"""Load and validate the design-only Valentine's gift catalog.

A ready flag means draft artwork exists; it does not approve an image or make
it a game asset.
"""
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parent
SAMPLES = ROOT / "samples"
CATALOG = ROOT / "gift_catalog.json"
REGION_IDS = ("fire", "air", "earth", "water")


def load_catalog():
    data = json.loads(CATALOG.read_text(encoding="utf-8"))
    regions = data["regions"]
    if tuple(region["id"] for region in regions) != REGION_IDS:
        raise ValueError("Expected the four regions in their published order")
    seen = set()
    for region in regions:
        if not isinstance(region["name_ru"], str) or not region["name_ru"].strip():
            raise ValueError("A region needs a name")
        if len(region["gifts"]) != 5:
            raise ValueError(f"Expected five gifts in {region['id']}")
        for gift in region["gifts"]:
            gift_id = gift["id"]
            if not re.fullmatch(rf"val_{region['id']}_[a-z0-9_]+", gift_id):
                raise ValueError(f"Invalid gift ID: {gift_id}")
            if gift_id in seen:
                raise ValueError(f"Duplicate gift ID: {gift_id}")
            if type(gift["ready"]) is not bool:
                raise ValueError(f"Readiness must be true or false: {gift_id}")
            for field in ("name_ru", "name_en"):
                if not isinstance(gift[field], str) or not gift[field].strip():
                    raise ValueError(f"Missing {field} for {gift_id}")
            seen.add(gift_id)
    return regions


def iter_gifts(regions):
    for region in regions:
        for gift in region["gifts"]:
            yield region, gift
