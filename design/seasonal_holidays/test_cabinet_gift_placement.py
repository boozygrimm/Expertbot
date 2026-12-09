#!/usr/bin/env python3
"""Check that all preview gifts visually reach their own cushion surfaces."""
from html.parser import HTMLParser
import unittest

from PIL import Image, ImageChops

from gift_catalog import ROOT, SAMPLES, iter_gifts, load_catalog


LOWERED_GIFTS = {"val_fire_rose", "val_air_balloon", "val_earth_bouquet", "val_water_mirror"}


class ShelfParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.items = []
        self.current = None
        self.pillow_shape = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get("class", "").split()
        if tag == "image" and attrs.get("id") == "pillow-shape":
            self.pillow_shape = attrs
        if tag == "g" and "shelf-item" in classes:
            if self.current is not None:
                raise ValueError("Unexpected nested shelf item")
            self.current = {"group": attrs}
            self.items.append(self.current)
        if self.current is not None:
            for name in ("shelf-hit", "gift-cushion", "gift-icon", "gift-aura", "gift-glint"):
                if name in classes:
                    if name in self.current:
                        raise ValueError(f"Duplicate {name}")
                    self.current[name] = attrs

    def handle_endtag(self, tag):
        if tag == "g" and self.current is not None:
            self.current = None


def solid_alpha(image):
    """Ignore faint antialias pixels when testing visible overlap."""
    return image.getchannel("A").point(lambda value: 255 if value >= 128 else 0)


class CabinetGiftPlacementTests(unittest.TestCase):
    def test_every_gift_reaches_its_own_cushion_inside_its_touch_target(self):
        parser = ShelfParser()
        parser.feed((ROOT / "index.html").read_text(encoding="utf-8"))
        gifts = [gift for _, gift in iter_gifts(load_catalog())]
        self.assertEqual([item["group"]["data-gift-id"] for item in parser.items], [gift["id"] for gift in gifts])
        self.assertEqual(parser.pillow_shape["href"], "sorting_cabinet_pillow.webp")
        pillow_size = (int(parser.pillow_shape["width"]), int(parser.pillow_shape["height"]))
        with Image.open(ROOT / parser.pillow_shape["href"]) as source:
            pillow = solid_alpha(source.convert("RGBA").resize(pillow_size, Image.Resampling.LANCZOS))

        for item in parser.items:
            gift_id = item["group"]["data-gift-id"]
            with self.subTest(gift=gift_id):
                hit, cushion, icon = item["shelf-hit"], item["gift-cushion"], item["gift-icon"]
                self.assertEqual(cushion["href"], "#pillow-shape")
                self.assertEqual(icon["href"], f"samples/{gift_id}.webp")
                x, y = int(hit["x"]), int(hit["y"])
                target = (int(hit["width"]), int(hit["height"]))
                cushion_xy = (int(cushion["x"]) - x, int(cushion["y"]) - y)
                icon_xy = (int(icon["x"]) - x, int(icon["y"]) - y)
                icon_size = (int(icon["width"]), int(icon["height"]))
                for origin, size in ((cushion_xy, pillow_size), (icon_xy, icon_size)):
                    self.assertGreaterEqual(origin[0], 0)
                    self.assertGreaterEqual(origin[1], 0)
                    self.assertLessEqual(origin[0] + size[0], target[0])
                    self.assertLessEqual(origin[1] + size[1], target[1])

                with Image.open(SAMPLES / f"{gift_id}.webp") as source:
                    gift = solid_alpha(source.convert("RGBA").resize(icon_size, Image.Resampling.LANCZOS))
                # Check the visible bottom rather than the transparent image
                # rectangle. Named gifts intentionally sit lower; the kite's
                # long ribbon extends closer to the front edge of its cushion.
                bottom_in_cushion = icon_xy[1] + gift.getbbox()[3] - cushion_xy[1]
                minimum, maximum = ((33, 40) if gift_id == "val_air_kite" else
                                    (25, 32) if gift_id in LOWERED_GIFTS else (14, 25))
                self.assertGreaterEqual(bottom_in_cushion, minimum)
                self.assertLessEqual(bottom_in_cushion, maximum)
                pillow_mask = Image.new("L", target, 0)
                gift_mask = Image.new("L", target, 0)
                pillow_mask.paste(pillow, cushion_xy)
                gift_mask.paste(gift, icon_xy)
                self.assertIsNotNone(ImageChops.multiply(pillow_mask, gift_mask).getbbox(), "visible silhouettes do not touch")

    def test_glints_are_on_gifts_and_do_not_take_pointer_events(self):
        parser = ShelfParser()
        parser.feed((ROOT / "index.html").read_text(encoding="utf-8"))
        per_shelf = [0, 0, 0, 0]
        for index, item in enumerate(parser.items):
            if "gift-glint" not in item:
                continue
            gift_id = item["group"]["data-gift-id"]
            with self.subTest(gift=gift_id):
                shelf = index // 5
                per_shelf[shelf] += 1
                icon, glint = item["gift-icon"], item["gift-glint"]
                self.assertEqual(glint["href"], "#sparkle-shape")
                self.assertEqual(glint["pointer-events"], "none")
                self.assertEqual(glint["aria-hidden"], "true")
                self.assertEqual(glint["data-shelf"], str(shelf + 1))
                x = int(glint["x"]) - int(icon["x"])
                y = int(glint["y"]) - int(icon["y"])
                width, height = int(icon["width"]), int(icon["height"])
                # The halo stays within the image rectangle and its center is
                # over actual artwork, not a transparent margin.
                self.assertTrue(13 <= x < width - 13 and 13 <= y < height - 13)
                with Image.open(SAMPLES / f"{gift_id}.webp") as source:
                    alpha = source.convert("RGBA").resize((width, height), Image.Resampling.LANCZOS).getchannel("A")
                self.assertGreaterEqual(alpha.getpixel((x, y)), 128)
        self.assertEqual(per_shelf, [3, 3, 3, 3])

    def test_auras_follow_their_gifts_and_do_not_take_pointer_events(self):
        parser = ShelfParser()
        parser.feed((ROOT / "index.html").read_text(encoding="utf-8"))
        per_shelf = [0, 0, 0, 0]
        for index, item in enumerate(parser.items):
            if "gift-aura" not in item:
                continue
            with self.subTest(gift=item["group"]["data-gift-id"]):
                per_shelf[index // 5] += 1
                icon, aura = item["gift-icon"], item["gift-aura"]
                self.assertEqual(int(aura["cx"]), int(icon["x"]) + 55)
                self.assertEqual(int(aura["cy"]), int(icon["y"]) + 50)
                self.assertEqual((int(aura["rx"]), int(aura["ry"])), (62, 59))
                self.assertEqual(aura["fill"], "url(#gift-aura-gradient)")
                self.assertEqual(aura["pointer-events"], "none")
                self.assertEqual(aura["aria-hidden"], "true")
        self.assertEqual(per_shelf, [2, 2, 2, 2])


if __name__ == "__main__":
    unittest.main()
