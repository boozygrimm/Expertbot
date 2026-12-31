import unittest
from unittest.mock import patch

import report


class ProbeTest(unittest.TestCase):
    def check(self, message, result='success'):
        run = dict(head_sha='abc', conclusion=result, run_attempt=2)
        job = dict(name='ExpertLab / probe', conclusion='success', check_run_url='/checks/7')
        def notice(value):
            return [dict(annotation_level='notice', message=value)]
        responses = [run, {'jobs': [job]}, notice('expertlab-v1 hosted abc 42 1'),
                     {'jobs': [job]}, notice(message)]
        with patch.object(report, 'get', side_effect=responses), patch('builtins.print'):
            return report.report(42, 'abc', probe=True)

    def test_success(self):
        self.assertEqual(self.check('expertlab-v1 hosted abc 42 2'), 0)

    def test_failed_run(self):
        self.assertEqual(self.check('expertlab-v1 hosted abc 42 2', 'failure'), 1)

    def test_reject_old_or_unrelated_result(self):
        for value in ('abc 42 1', 'abc 41 2', 'def 42 2'):
            with self.assertRaises(ValueError):
                self.check('expertlab-v1 hosted ' + value)


class LookupTest(unittest.TestCase):
    sha = 'a' * 40
    probe = dict(id=42, head_sha=sha, path='.github/workflows/expertlab.yml')

    def test_find_across_pages(self):
        other = dict(self.probe, path='.github/workflows/checks.yml')
        with patch.object(report, 'get', side_effect=[{'workflow_runs': [other]*100},
                          {'workflow_runs': [self.probe]}]) as get:
            self.assertEqual(report.find_probe(self.sha), 42)
            get.assert_called_with(f'actions/runs?head_sha={self.sha}&per_page=100&page=2')

    def test_no_guess(self):
        for rows in ([], [dict(self.probe, head_sha='b'*40)], [self.probe, dict(self.probe, id=43)]):
            with patch.object(report, 'get', return_value={'workflow_runs': rows}), self.assertRaises(ValueError):
                report.find_probe(self.sha)
        with self.assertRaises(ValueError):
            report.find_probe('abc')
