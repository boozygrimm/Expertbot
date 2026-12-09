#!/usr/bin/env python3
"""Focused checks for the draft gift cutouts; these are not game assets."""
from pathlib import Path
import tempfile
import unittest

from PIL import Image, ImageDraw

from gift_catalog import iter_gifts, load_catalog
from make_gift_samples import IDS, SAMPLES, SIZE, cut_green_screen


class GiftSampleTests(unittest.TestCase):
    def test_catalog_has_twenty_unique_gifts_and_tracks_missing_art(self):
        regions = load_catalog()
        self.assertEqual([len(region["gifts"]) for region in regions], [5, 5, 5, 5])
        gifts = [gift for _, gift in iter_gifts(regions)]
        self.assertEqual(len({gift["id"] for gift in gifts}), 20)
        self.assertEqual([sum(gift["ready"] for gift in region["gifts"]) for region in regions], [5, 5, 5, 5])
        for gift in gifts:
            for suffix in ("_master.png", ".webp"):
                with self.subTest(gift_id=gift["id"], suffix=suffix):
                    self.assertEqual((SAMPLES / f"{gift['id']}{suffix}").is_file(), gift["ready"])
        self.assertEqual({p.stem for p in SAMPLES.glob("val_*.webp")}, set(IDS))

    def test_all_sample_webps_have_real_transparency_and_clear_margins(self):
        for item_id in IDS:
            with self.subTest(item_id=item_id), Image.open(SAMPLES / f"{item_id}.webp") as image:
                self.assertEqual(image.size, SIZE)
                self.assertEqual(image.mode, "RGBA")
                alpha = image.getchannel("A")
                self.assertEqual(alpha.getextrema(), (0, 255))
                for point in ((0, 0), (191, 0), (0, 191), (191, 191)):
                    self.assertEqual(alpha.getpixel(point), 0)
                left, top, right, bottom = alpha.getbbox()
                self.assertGreater(left, 0)
                self.assertGreater(top, 0)
                self.assertLess(right, 192)
                self.assertLess(bottom, 192)
                self.assertGreater(sum(alpha.histogram()[1:255]), 0, "edges should be antialiased")
                # A few cyan highlights are legitimate; strongly green pixels
                # above this threshold indicate obvious unremoved screen color.
                pixels = image.convert("RGBA").tobytes()
                green_screen_pixels = sum(
                    1 for red, green, blue, opacity in zip(
                        pixels[::4], pixels[1::4], pixels[2::4], pixels[3::4]
                    )
                    if opacity >= 32 and green > max(red, blue) + 75 and green > 100
                )
                self.assertLess(green_screen_pixels, 50)

    def test_all_ready_masters_are_1024_square_pngs(self):
        for item_id in IDS:
            with self.subTest(item_id=item_id), Image.open(SAMPLES / f"{item_id}_master.png") as image:
                self.assertEqual(image.format, "PNG")
                self.assertEqual(image.size, (1024, 1024))
                self.assertEqual(image.mode, "RGB")

    def test_cutout_keeps_real_red_and_cyan_interior_pixels(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "sample.png"
            image = Image.new("RGB", (1024, 1024), (0, 255, 0))
            draw = ImageDraw.Draw(image)
            draw.rectangle((200, 200, 823, 823), fill=(160, 30, 40))
            draw.rectangle((300, 300, 500, 500), fill=(40, 170, 200))
            image.save(source)
            result = cut_green_screen(source)
            self.assertEqual(result.size, SIZE)
            self.assertEqual(result.getpixel((0, 0))[3], 0)
            red = result.getpixel((130, 130))
            cyan = result.getpixel((75, 75))
            self.assertEqual(red, (160, 30, 40, 255))
            self.assertEqual(cyan, (40, 170, 200, 255))

    def test_lower_cutoff_clears_duller_green_without_changing_cyan(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "dull-green.png"
            image = Image.new("RGB", (1024, 1024), (38, 210, 35))
            draw = ImageDraw.Draw(image)
            draw.rectangle((200, 200, 823, 823), fill=(160, 30, 40))
            draw.rectangle((300, 300, 500, 500), fill=(40, 170, 200))
            image.save(source)
            result = cut_green_screen(source, background_cutoff=165)
            self.assertEqual(result.getpixel((0, 0))[3], 0)
            self.assertEqual(result.getpixel((130, 130)), (160, 30, 40, 255))
            self.assertEqual(result.getpixel((75, 75)), (40, 170, 200, 255))


if __name__ == "__main__":
    unittest.main()
