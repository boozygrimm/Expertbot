import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import cards
from cards_seed import inventory


class JournalTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'journal.sqlite'

    def call(self, op, **data):
        return cards.registry(self.path, dict(op=op, **data), inventory() if op == 'seed' else None)

    def edit(self, key, **patch):
        return self.call('change', data=dict(id=1, version=1, fields=patch, key=key))

    def test_receipts_versions_and_restore(self):
        self.assertEqual(self.call('seed')['added'], 78)
        self.assertEqual(self.path.stat().st_mode & 0o077, 0)
        self.assertEqual(self.edit('first', status='research')['added'], 1)
        self.assertEqual(self.edit('first', status='research')['added'], 0)
        self.assertEqual(self.call('seed')['added'], 0)
        for key in ('first','second'):
            with self.assertRaises(ValueError):
                self.edit(key, status='active')
        original = self.call('export')
        copy = self.path.with_suffix('.copy')
        cards.registry(copy, dict(op='restore', snapshot=original))
        self.assertEqual(cards.registry(copy, dict(op='export')), original)
        with self.assertRaises(ValueError):
            self.call('restore', snapshot=original)
        original['events'].pop()
        with self.assertRaises(ValueError):
            cards.unpack(original)

    def test_bad_changes_rollback(self):
        self.call('seed')
        for bad in (dict(depends=[1]),dict(depends=[99]),dict(priority='urgent'),dict(status='done'),
                    dict(status='deferred'),dict(source=''),dict(due='2027-02-29'),dict(author='unknown'),
                    dict(memories=['?']),dict(status='later'),dict(arbitrary=0)):
            with self.assertRaises(ValueError):
                self.edit('bad', **bad)
        self.edit('a', depends=[2])
        with self.assertRaises(ValueError):
            self.call('change', data=dict(id=2, version=1, key='b', fields=dict(depends=[1])))
        self.assertEqual(len(self.call('export')['events']), 79)

    def test_multiple_pages_and_revision_guard(self):
        import secrets
        self.call('seed')
        for i in range(5):
            self.call('change', data=dict(key=str(i), fields=inventory()[0] | dict(title=secrets.token_hex(850))))
        page = self.call('page')
        self.assertTrue(page['more'])
        self.assertEqual(cards.download(lambda req: cards.registry(self.path, req)), self.call('export'))
        self.edit('update', status='active')
        with self.assertRaises(ValueError):
            self.call('page', page=1, token=page['token'])

    def test_queries(self):
        self.call('seed')
        def query(*args):
            return json.loads(subprocess.check_output([sys.executable, cards.__file__, '--db', self.path,
                                                       *args, '--json']))
        self.assertEqual(query('list')['total'], 74)
        self.assertEqual(query('list', '--all')['total'], 78)
        self.assertEqual(query('list', '--calendar')['total'], 2)
        self.assertEqual(query('list', '--area', 'газета', '--author', 'owner')['rows'][0]['id'], 71)
        self.assertEqual(query('list', '--limit', '1', '--offset', '1')['rows'][0]['id'], 2)
        self.assertEqual(query('list', '--ready')['total'], 0)
        self.edit('activate', status='agreed', autonomous=True)
        self.assertEqual(query('list','--autonomous','--ready')['total'], 1)
        self.assertEqual(query('history', '--days', '7', '--id', '1')['total'], 2)
