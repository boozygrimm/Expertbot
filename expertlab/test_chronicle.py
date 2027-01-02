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

    def test_shifted_across_fragments(self):
        from seams import audit
        phrase = ''.join(chr(1000+i) for i in range(120))
        rows = [dict(ref=str(i), text=t, gap_after=i==1, candidate=0)
                for i,t in enumerate([phrase[:50],phrase[50:]+'🐈','x'+phrase,'other'])]
        hit, = audit(rows)
        self.assertEqual((hit['left'],hit['right'],hit['length'],hit['intervening']),
                         (['0',0],['2',1],120,2))
        rows[2]['text'] = phrase[:95]
        self.assertEqual(next(audit(rows))['kind'],'unresolved')
        rows[1]['text'] = phrase[50:]
        rows[2]['text'] = phrase
        self.assertEqual(next(audit(rows))['kind'],'direct')

    def test_preview_keeps_unknown_insertion(self):
        from reconstruct import preview
        header = ''.join(chr(1200+i) for i in range(120))
        block = ''.join(chr(1500+i) for i in range(180))
        for middle in (header, 'other'):
            parts = [header+'!',block,middle,block]
            rows = [dict(ref=str(i),text=t,gap_after=i in (1,2),candidate=0,
                         from_end=sum(map(len,parts[i+1:]))) for i,t in enumerate(parts)]
            *hits, result = preview(rows)
            self.assertEqual(len(hits),2)
            self.assertEqual(len(result['cuts']),int(middle==header))
            self.assertEqual(result['view'],header+'!'+block if middle==header else ''.join(parts))

    def test_exchange_markers_cross_fragments(self):
        from turns import exchanges
        left = 'Intro\n00:13\n1m 2s | [ti'
        right = 'me]\n11:36\n🐈\nRan commands\n1\nAnswer\n5s | [time]\n25:00\n'
        rows = [dict(ref='a',text=left,from_end=len(right),gap_after=False),
                dict(ref='b',text=right,from_end=0,gap_after=False)]
        first, second = exchanges(rows)
        self.assertEqual(first['text']+second['text'],left+right)
        self.assertEqual(second['possible_reply'],['b',right.index('Ran')])
        self.assertEqual(second['reply_offset'],2)
        rows[1]['gap_after'] = True
        self.assertNotIn('possible_reply',list(exchanges(rows))[1])
