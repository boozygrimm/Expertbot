import base64
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zlib

import paper_delivery as lab
import paper_receiver as studio


class Delivery(unittest.TestCase):
    def test_embedded_host(self):
        scope = {}
        exec(Path(lab.__file__).read_text(),scope)
        self.assertIn("os",scope)
        self.assertEqual(scope["deliver"]("0","stage","","")["error"],"package")

    def test_staging_is_resumable_and_bound_to_preview(self):
        with tempfile.TemporaryDirectory() as d, patch.object(studio,'ROOT',Path(d)):
            root = Path(d)
            folder = root/'results/123'
            folder.mkdir(parents=True)
            (root/'state').mkdir()
            (folder/'report.json').write_text(json.dumps(dict(run='123',result='preview',pages=1,stats=dict(included=1))))
            (folder/'1.txt').write_text('Hello')
            (root/'state/preview.json').write_text(json.dumps(dict(messages=['Hello'])))
            raw = json.dumps(dict(items=[dict(rich_message=dict(blocks=[dict(text='Hello')]))])).encode()
            (root/'state/channel-plan.json').write_bytes(raw)
            digest,data,titles = lab.package(root,'123')
            self.assertEqual(titles,['Hello'])
            self.assertEqual(digest,hashlib.sha256(raw).hexdigest())
            for _ in range(2):
                self.assertEqual(studio.receiver('append',digest,0,data[:10]),dict(offset=10))
            studio.receiver('append',digest,10,data[10:])
            self.assertEqual(zlib.decompress(base64.b64decode(next(root.glob('*.b64')).read_bytes())),raw)
            (folder/'1.txt').write_text('Other')
            with self.assertRaises(ValueError):
                lab.package(root,'123')

    def test_blind(self):
        import language_trial,random
        variants = {k:dict(headline='h',body='t') for k in ('a','b','c','d')}
        texts,key = language_trial.blind([variants]*3+[dict(list(variants.items())[:2])],random.Random(7))
        self.assertEqual(len(key),14)
        self.assertTrue(all(t.startswith('Проба ') for t in texts))
        self.assertEqual(set(key[:4]),set(variants))
