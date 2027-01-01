"""Container entry point. Never run the test sweep against an external database."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

from pymongo import MongoClient


def main(paths):
    uri = 'mongodb://127.0.0.1:27017'
    if any(os.environ.get(k) != uri for k in ('MONGO_URI', 'TEST_MONGO_URI')):
        raise SystemExit('Unexpected database')
    with MongoClient(uri, serverSelectionTimeoutMS=30000) as db:
        version = db.server_info()['version']
        db.lab_probe.health.insert_one({'probe': 1})
        if db.lab_probe.health.count_documents({}) != 1:
            raise SystemExit('Expected a fresh database')
        db.drop_database('lab_probe')
    if not paths:
        paths = Path(__file__).with_name('block1.txt').read_text().splitlines()
    trace = paths == ['@impact']
    plugins = ['-p', 'expertlab.bench.impact'] if trace else []
    if trace:
        paths = ['tests']
    start = time.monotonic()
    profiles = {
        'media': ['handlers/voice_rec.py', 'handlers/image_gen.py', 'handlers/bender_clip.py'],
        'editorial': ['news_prototype/editorial_meeting.py', 'news_prototype/editorial_worker.py'],
    }
    modes = {'@clean-full', '@clean-selected', '@challenge-full', '@challenge-selected'}
    modes.update(f'@{name}-{scope}' for name in profiles for scope in ('clean', 'full', 'selected'))
    if len(paths) == 1 and paths[0] in modes:
        mode, scope = paths[0][1:].split('-')
        plugins = ['-n', '2']
        if mode != 'clean' and scope != 'clean':
            plugin = mode + '_challenge' if mode in profiles else 'challenge'
            plugins.extend(['-p', 'expertlab.bench.' + plugin])
        paths = ['tests']
        if scope == 'clean':
            scope = 'selected'
        if scope == 'selected':
            from tests import _impact as observer
            sources = {p: Path(p).read_bytes() for p in observer.git(
                'ls-files', '-z', '*.py').decode().split('\0') if p}
            tests = {str(p) for p in Path('tests').glob('test_*.py')}
            changes = profiles.get(mode, ['handlers/music.py', 'ai_music_query.py',
                                          'news_prototype/editorial_meeting.py'])
            plan, _, reason = observer.select(changes, sources, tests)
            if reason:
                raise RuntimeError('Unexpected full fallback')
            paths = sorted(plan)
    result = subprocess.run([sys.executable, '-m', 'pytest', *plugins, '-q', '-W', 'error::RuntimeWarning',
                             '-W', 'error::pytest.PytestUnraisableExceptionWarning',
                             '--junitxml=/tmp/results.xml', '--', *paths], check=False)
    rows = []
    for test in ET.parse('/tmp/results.xml').iter('testcase'):
        state = next((s for s in ('error', 'failure', 'skipped') if test.find(s) is not None), 'passed')
        rows.append([test.get('classname', ''), test.get('name', ''), state])
    payload = [version, int(time.monotonic()-start), rows]
    if trace:
        payload.append(json.loads(Path('/tmp/impact.json').read_text()))
    Path('/tmp/result.json').write_text(json.dumps(payload))
    return result.returncode


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
