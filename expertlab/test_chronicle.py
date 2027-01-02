import json
import sqlite3
import unittest
from unittest.mock import Mock

from chronicle import ingest, timeline


class Chronicle(unittest.TestCase):
    def test_growth_replay_and_conflict(self):
        db = sqlite3.connect(':memory:')
        def load(*texts):
            meta = dict(format='splint-3', run='a', parts=1, part=1, total=2*len(texts), gaps=0)
            rows = [dict(text=t, gap=False, part=1) for t in texts]
            source = Mock()
            source.read_bytes.return_value = '\n'.join(map(json.dumps,[meta,*rows])).encode()
            return ingest(db, source)['added']
        self.assertEqual(load('🐈'),1)
        self.assertEqual(load('🐈','ab'),1)
        self.assertEqual(load('🐈'),0)
        self.assertEqual(load('🐈','ab'),0)
        with self.assertRaises(ValueError):
            load('cd','ab')
        with self.assertRaises(ValueError):
            load('a')
        self.assertEqual(''.join(r['text'] for r in reversed(list(timeline(db,'a')))), 'ab🐈')
