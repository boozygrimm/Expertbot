#!/usr/bin/env python3
"""Check the design-only replacement cabinet and preserved original scene."""
import hashlib
import unittest

from PIL import Image, ImageChops, ImageStat

from make_sorting_cabinet import HERE, MASTER, MASTER_SIZE, OUTPUT, build_cutout


class SortingCabinetTests(unittest.TestCase):
    def test_original_scene_is_unchanged(self):
        digest = hashlib.sha256((HERE / "valentine_mail_sorting_concept.png").read_bytes()).hexdigest()
        self.assertEqual(digest, "fd9a47095bbebfd382217b1ae5c45834880801246463cf235c0e22cb87f3c581")

    def test_cabinet_is_an_independent_transparent_layer(self):
        with Image.open(MASTER) as master:
            self.assertEqual(master.size, MASTER_SIZE)
        with Image.open(OUTPUT) as opened:
            image = opened.convert("RGBA")
        self.assertEqual(image.size, (735, 1218))
        alpha = image.getchannel("A")
        self.assertEqual(alpha.getextrema(), (0, 255))
        self.assertGreater(sum(alpha.histogram()[1:255]), 0)
        for point in ((0, 0), (image.width - 1, 0), (0, image.height - 1), (image.width - 1, image.height - 1)):
            self.assertEqual(alpha.getpixel(point), 0)
        pixels = image.tobytes()
        greens = sum(1 for red, green, blue, opacity in zip(pixels[::4], pixels[1::4], pixels[2::4], pixels[3::4])
                     if opacity >= 32 and green > max(red, blue) + 75 and green > 100)
        self.assertLess(greens, 100, "chroma key should not leak onto the new cabinet")

    def test_cutout_matches_its_master(self):
        expected = build_cutout()
        with Image.open(OUTPUT) as opened:
            actual = opened.convert("RGBA")
        self.assertIsNone(ImageChops.difference(expected.getchannel("A"), actual.getchannel("A")).getbbox())
        diff = ImageChops.difference(expected.convert("RGB"), actual.convert("RGB"))
        self.assertTrue(all(value < 12 for value in ImageStat.Stat(diff, actual.getchannel("A")).mean))


if __name__ == "__main__":
    unittest.main()
