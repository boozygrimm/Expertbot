import sqlite3
import unittest
from prewrite import record


class Prewrite(unittest.TestCase):
    def test_replay_and_divergence(self):
        db = sqlite3.connect(':memory:')
        for key in ('a','b'):
            record(db,key,'user','again')
            pending = record(db,key,'prepared','answer')
            self.assertEqual(pending['state'],'pending')
            self.assertEqual(record(db,key,'prepared','answer'),pending)
            with self.assertRaises(ValueError):
                record(db,key,'prepared','rewrite')
        self.assertEqual(record(db,'a','observed','answer')['state'],'equal')
        changed = record(db,'b','observed','answer!')
        self.assertEqual(changed['state'],'different')
        self.assertEqual(changed['messages']['prepared'],'answer')
        with self.assertRaises(ValueError):
            record(db,'c','observed','answer')
