#!/usr/bin/env python3
"""Check design-only post-collection icon and pilot portrait samples."""
import unittest

from PIL import Image, ImageChops, ImageStat

from make_samples import GAME_REFS, ICONS, REFERENCES, REPO, SAMPLES, cut_green_screen, make_portrait


class PostCollectionSamplesTests(unittest.TestCase):
    def test_game_references_are_exact_copies(self):
        for name, game_path in GAME_REFS.items():
            with self.subTest(name=name):
                self.assertEqual((REFERENCES / name).read_bytes(), (REPO / game_path).read_bytes())

    def test_both_icons_have_alpha_clear_margins_and_antialiased_edges(self):
        for item_id in ICONS:
            with self.subTest(item_id=item_id), Image.open(SAMPLES / f"{item_id}.webp") as image:
                self.assertEqual(image.size, (192, 192))
                self.assertEqual(image.mode, "RGBA")
                alpha = image.getchannel("A")
                self.assertEqual(alpha.getextrema(), (0, 255))
                left, top, right, bottom = alpha.getbbox()
                self.assertGreater(left, 0)
                self.assertGreater(top, 0)
                self.assertLess(right, 192)
                self.assertLess(bottom, 192)
                self.assertGreater(sum(alpha.histogram()[1:255]), 0)
                for point in ((0, 0), (191, 0), (0, 191), (191, 191)):
                    self.assertEqual(alpha.getpixel(point), 0)
                pixels = image.tobytes()
                green_screen = sum(
                    1 for red, green, blue, opacity in zip(
                        pixels[::4], pixels[1::4], pixels[2::4], pixels[3::4]
                    )
                    if opacity >= 32 and green > max(red, blue) + 75 and green > 100
                )
                self.assertLess(green_screen, 50)

    def test_icons_still_match_their_masters(self):
        for item_id in ICONS:
            with self.subTest(item_id=item_id):
                generated = cut_green_screen(SAMPLES / f"{item_id}_master.png")
                with Image.open(SAMPLES / f"{item_id}.webp") as image:
                    saved = image.convert("RGBA")
                # Alpha is lossless; allow small color differences from WebP
                # compression, including across different libwebp versions.
                self.assertIsNone(ImageChops.difference(generated.getchannel("A"), saved.getchannel("A")).getbbox())
                diff = ImageChops.difference(generated.convert("RGB"), saved.convert("RGB"))
                self.assertTrue(all(value < 12 for value in ImageStat.Stat(diff, saved.getchannel("A")).mean))

    def test_portrait_changes_only_the_shoulder_and_preserves_face(self):
        source = REPO / GAME_REFS["quartermaster_portrait.webp"]
        with Image.open(source) as image:
            original = image.convert("RGB")
        with Image.open(SAMPLES / "quartermaster_valentine_composite.png") as image:
            composite = image.convert("RGB")
        with Image.open(SAMPLES / "quartermaster_valentine_composite.webp") as image:
            lossless = image.convert("RGB")
        self.assertEqual(original.size, (420, 420))
        self.assertIsNone(ImageChops.difference(composite, lossless).getbbox())
        change = ImageChops.difference(original, composite)
        self.assertIsNone(change.crop((90, 70, 300, 325)).getbbox(), "face and monocle must be unchanged")
        box = change.getbbox()
        self.assertIsNotNone(box, "the small heart pin must actually be present")
        self.assertGreaterEqual(box[0], 295)
        self.assertGreaterEqual(box[1], 338)
        self.assertLessEqual(box[2], 333)
        self.assertLessEqual(box[3], 375)
        rebuilt = make_portrait(source, SAMPLES / "quartermaster_valentine_candidate.png")
        self.assertIsNone(ImageChops.difference(composite, rebuilt).getbbox())


if __name__ == "__main__":
    unittest.main()
