"""Offline model of conditional updates on one event; no Telegram or timer."""
import sqlite3
import unittest


class StockTrial(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.execute('CREATE TABLE stock(event PRIMARY KEY, version, msg, due, expires, state, receipt)')
        self.db.execute("INSERT INTO stock VALUES('vortex',1,198,10,20,'ready',NULL)")

    def change(self, version, msg=None):
        return self.db.execute('''UPDATE stock SET version=version+1,msg=?,state=?
            WHERE event='vortex' AND version=? AND state='ready' ''',
            (msg, 'ready' if msg else 'withdrawn', version)).rowcount

    def claim(self, version, now):
        with self.db:
            return self.db.execute('''UPDATE stock SET state='unknown'
                WHERE event='vortex' AND version=? AND state='ready'
                AND due<=? AND expires>? RETURNING msg''',(version,now,now)).fetchone()

    def test_replace_and_lost_receipt(self):
        self.assertTrue(self.change(1,199))
        self.assertFalse(self.change(1,200))
        self.assertIsNone(self.claim(1,10))
        self.assertEqual(self.claim(2,10),(199,))
        self.assertFalse(self.change(2))
        self.assertIsNone(self.claim(2,11))

    def test_withdraw(self):
        self.assertTrue(self.change(1))
        self.assertIsNone(self.claim(2,10))
        self.assertFalse(self.change(2,199))

    def test_window(self):
        for now in (9,20,21):
            self.assertIsNone(self.claim(1,now))
