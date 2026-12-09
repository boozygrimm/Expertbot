#!/usr/bin/env python3
"""Checks for the non-destructive black-velvet cabinet design preview."""
import hashlib
import unittest

from PIL import Image, ImageChops, ImageStat

from make_cabinet_velvet import (
    CABINET_CROP,
    FABRIC_SIZE,
    PILLOW_MASTER,
    PILLOW_OUTPUT,
    PILLOW_SIZE,
    VELVET_MASTER,
    VELVET_OUTPUT,
    build_pillow,
    build_velvet,
)
from make_sorting_cabinet import HERE, OUTPUT as CABINET_OUTPUT


class CabinetVelvetTests(unittest.TestCase):
    def test_sources_stay_unchanged_and_fabric_masters_have_expected_dimensions(self):
        for path, digest in (
            (HERE / "valentine_mail_sorting_concept.png", "fd9a47095bbebfd382217b1ae5c45834880801246463cf235c0e22cb87f3c581"),
            (CABINET_OUTPUT, "ec5f316df758561c2a5607de876d1324967b58a8d1da98395fe425604ae4da9d"),
        ):
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), digest)
        for path in (VELVET_MASTER, PILLOW_MASTER):
            with Image.open(path) as image:
                self.assertEqual(image.size, FABRIC_SIZE)

    def test_velvet_covers_only_the_back_panels_not_frame_lamps_or_open_arches(self):
        with Image.open(VELVET_OUTPUT) as opened:
            image = opened.convert("RGBA")
        self.assertEqual(image.size, (735, 1218))
        alpha = image.getchannel("A")
        self.assertEqual(alpha.getextrema(), (0, 255))

        def at_master(x, y):
            return alpha.getpixel((x - CABINET_CROP[0], y - CABINET_CROP[1]))

        # Two fabric panels for each of four shelves.
        for y in (280, 510, 740, 970):
            for x in (240, 500):
                self.assertEqual(at_master(x, y), 255, (x, y))
        # Left side, gold center post, right post, lamp, shelf edge, side arch,
        # and foot are untouched by the velvet overlay.
        for x, y in ((70, 300), (372, 280), (616, 340), (285, 158),
                     (400, 380), (680, 500), (160, 1200)):
            self.assertEqual(at_master(x, y), 0, (x, y))
        means = ImageStat.Stat(image, alpha).mean[:3]
        self.assertLess(max(means), 45, means)
        self.assertLess(max(means) - min(means), 8, means)
        self.assertGreater(ImageStat.Stat(image, alpha).stddev[0], 8, "fabric should have visible texture")

    def test_cushion_has_clean_transparency_and_red_velvet(self):
        with Image.open(PILLOW_OUTPUT) as opened:
            image = opened.convert("RGBA")
        self.assertEqual(image.size, PILLOW_SIZE)
        alpha = image.getchannel("A")
        self.assertEqual(alpha.getextrema(), (0, 255))
        self.assertGreater(sum(alpha.histogram()[1:255]), 0)
        for point in ((0, 0), (image.width - 1, 0), (0, image.height - 1), (image.width - 1, image.height - 1)):
            self.assertEqual(alpha.getpixel(point), 0)
        visible = alpha.point(lambda value: 255 if value >= 32 else 0).getbbox()
        self.assertGreater(visible[0], 0)
        self.assertGreater(visible[1], 0)
        self.assertLess(visible[2], image.width)
        self.assertLess(visible[3], image.height)
        pixels = image.tobytes()
        greens = sum(1 for red, green, blue, opacity in zip(pixels[::4], pixels[1::4], pixels[2::4], pixels[3::4])
                     if opacity >= 32 and green > max(red, blue) + 70 and green > 100)
        self.assertLess(greens, 20, "the green-screen background must not leak")
        red, green, blue = ImageStat.Stat(image, alpha).mean[:3]
        self.assertGreater(red, green * 1.5)
        self.assertGreater(red, blue * 1.5)

    def test_cutouts_match_their_masters(self):
        for expected, path in ((build_velvet(), VELVET_OUTPUT), (build_pillow(), PILLOW_OUTPUT)):
            with Image.open(path) as opened:
                actual = opened.convert("RGBA")
            self.assertEqual(actual.size, expected.size)
            self.assertIsNone(ImageChops.difference(expected.getchannel("A"), actual.getchannel("A")).getbbox())
            diff = ImageChops.difference(expected.convert("RGB"), actual.convert("RGB"))
            self.assertTrue(all(value < 12 for value in ImageStat.Stat(diff, actual.getchannel("A")).mean))


if __name__ == "__main__":
    unittest.main()
