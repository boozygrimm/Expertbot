import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from expertlab.bench.readout import report


class BenchReportTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / 'report.json'
        self.output = io.StringIO()

    def emit(self, rows):
        self.path.write_text(json.dumps(['7.0.20', 20, rows]))
        with redirect_stdout(self.output):
            report(self.path, 'a' * 40)

    def test_counts_exclude_parameter_values_and_passing_names(self):
        self.emit([['case', 'private', 'passed'], ['case', 'check[hidden]', 'skipped']])
        text = self.output.getvalue()
        self.assertIn('passed=1 skipped=1', text)
        self.assertIn('case.check', text)
        self.assertNotIn('hidden', text)
        self.assertNotIn('private', text)

    def test_no_false_success(self):
        with self.assertRaises(ValueError):
            self.emit([])
        for state in ('skipped', 'error', 'failure'):
            with self.subTest(state=state), self.assertRaises(SystemExit):
                self.emit([['case', 'test', state]])

    def test_mixed_results_still_fail(self):
        for state in ('failure', 'error'):
            with self.subTest(state=state), self.assertRaises(SystemExit):
                self.emit([['case', 'ok', 'passed'], ['case', 'bad', state]])

    def test_annotation_cannot_split_lines(self):
        self.emit([['case', 'ok', 'passed'], ['x', 'a\n::warning::x', 'skipped']])
        self.assertEqual(len(self.output.getvalue().splitlines()), 2)

    def test_impact_paths(self):
        for name in ('tests/test_music.py', 'tests/test_music.py\n::warning::x'):
            data = ['7.0.20', 20, [['case', 'ok', 'passed']], {'handlers/music.py': [name]}]
            self.path.write_text(json.dumps(data))
            with redirect_stdout(self.output):
                if '\n' in name:
                    with self.assertRaises(ValueError):
                        report(self.path, 'a' * 40)
                else:
                    report(self.path, 'a' * 40)
                    self.assertIn('handlers/music.py tests/test_music.py', self.output.getvalue())
