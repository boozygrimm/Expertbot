import json
from pathlib import Path
import tempfile
import unittest

import radar_trial


class RadarTrialTests(unittest.TestCase):
    def test_all_controls_have_editor_questions(self):
        import runpy
        voice = runpy.run_path(str(Path(__file__).parents[1]/'news_prototype/alkokula_style.py'))
        for title, topic, _ in radar_trial.CASES:
            self.assertTrue(voice['question'](topic,title))

    def test_archive_is_optional_and_bounded(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertEqual(radar_trial.archived(root), [])
            sources = {n: dict(text='а'*5000, private='hidden') for n in '123'}
            evidence = {n: dict(headline='Test',topic='games',sources={n:'ignored'}) for n in sources}
            for name, rows in [('sources',sources),('evidence',evidence)]:
                (root/(name+'.json')).write_text(json.dumps(rows))
            self.assertEqual(radar_trial.archived(root), [('Test','games','а'*2400)]*2)

    def test_bundle_uses_shared_check_and_no_registry(self):
        folder = Path(__file__).parent
        source = (folder/'radar_rules.py').read_text()+'\n'+(folder/'radar_trial.py').read_text()
        scope = {'__name__':'test'}
        exec(compile(source, 'study', 'exec'), scope)
        self.assertIn('radar', scope['PROMPT'])
        self.assertNotIn('cards', scope)
        self.assertEqual(len(scope['CASES']), 4)
