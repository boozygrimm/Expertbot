"""Only public test identifiers and aggregate counts leave the experiment."""
from collections import Counter
import json
from pathlib import Path
import re
import sys


def report(path, sha):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 4_000_000:
        raise ValueError('Invalid report')
    version, seconds, rows, *extra = json.loads(path.read_text())
    if not re.fullmatch(r'7\.\d+\.\d+', version) or type(seconds) is not int or not rows:
        raise ValueError('Missing results or unexpected MongoDB version')
    observations = []
    if extra:
        hits, = extra
        if not isinstance(hits, dict) or not hits or len(hits) > 30:
            raise ValueError('Invalid impact report')
        for source, files in sorted(hits.items()):
            if (not re.fullmatch(r'(?:handlers/|news_prototype/)?[a-z_0-9]+\.py', source)
                    or not isinstance(files, list) or len(files) > 300
                    or not all(re.fullmatch(r'tests/test_[a-z_0-9]+\.py', name) for name in files)):
                raise ValueError('Invalid impact path')
            observations.append(f'{source} {",".join(files)}')
    counts = Counter()
    labels = {state: Counter() for state in ('failure', 'error', 'skipped')}
    for suite, name, state in rows:
        if state not in ('passed', 'failure', 'error', 'skipped'):
            raise ValueError('Invalid result')
        counts[state] += 1
        if state != 'passed':
            label = re.sub(r'[^a-zA-Z0-9_.]', '_', suite + '.' + name.split('[')[0])[:160]
            labels[state][label] += 1
    totals = ' '.join(f'{s}={counts[s]}' for s in ('passed','skipped','failure','error'))
    print(f'::notice title=ExpertLab Mongo::{sha} mongo={version} seconds={seconds} {totals}')
    # Keep the totals and all observations within the runner annotation limit.
    for state, entries in labels.items():
        if entries:
            lines = [f'{label} x{count}' for label, count in sorted(entries.items())[:60]]
            print(f'::notice title=ExpertLab {state}::{len(entries)} names%0A' + '%0A'.join(lines))
    if observations:
        print('::notice title=Impact::' + '%0A'.join(observations))
    if counts['failure'] or counts['error'] or not counts['passed']:
        raise SystemExit(1)


if __name__ == '__main__':
    report(Path(sys.argv[1]), sys.argv[2])
