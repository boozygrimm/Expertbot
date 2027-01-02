"""Fox test: identical words, different acquired associations."""
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import attic


class FoxTest(unittest.TestCase):
    def test_same_cue_different_experience(self):
        for swap in (False, True):
            with self.subTest(swap=swap), TemporaryDirectory() as tmp:
                root = Path(tmp)
                with closing(attic.connect(root)) as db:
                    cues = ['напёрсток', 'камешек']
                    objects = [attic.remember(db, dict(source='каталог', episode=cue)) for cue in cues]
                    episodes = [attic.remember(db, dict(source='дневник', episode=text))
                                for text in ('Встреча у маяка', 'Прощание на вокзале')]
                    for cue, obj in zip(cues, objects):
                        self.assertEqual([x['memory']['id'] for x in attic.trail(db, cue)], [obj])
                    for i, obj in enumerate(objects):
                        attic.remember(db, dict(source='опыт', episode='Подарок на память',
                                                related=[obj, episodes[i ^ swap]]))
                    packet = attic.pack(db)
                    self.check_paths(db, cues, objects, episodes, swap)
                copy = root/'copy'
                copy.mkdir()
                with closing(attic.connect(copy)) as restored:
                    attic.merge(restored, packet)
                    self.check_paths(restored, cues, objects, episodes, swap)

    def check_paths(self, db, cues, objects, episodes, swap):
        for i, cue in enumerate(cues):
            expected = episodes[i ^ swap]
            self.assertEqual([x['id'] for x in attic.recall(db, cue)], [objects[i]])
            hits = [x for x in attic.trail(db, cue) if x['memory']['id'] in episodes]
            self.assertEqual([x['memory']['id'] for x in hits], [expected])
            self.assertEqual(hits[0]['match'], 'link')
            self.assertEqual(len(hits[0]['path']), 3)
        self.assertFalse(list(attic.trail(db, 'пуговица')))
