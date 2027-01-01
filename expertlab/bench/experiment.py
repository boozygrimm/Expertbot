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
    start = time.monotonic()
    result = subprocess.run([sys.executable, '-m', 'pytest', '-q', '-W', 'error::RuntimeWarning',
                             '-W', 'error::pytest.PytestUnraisableExceptionWarning',
                             '--junitxml=/tmp/results.xml', '--', *paths], check=False)
    rows = []
    for test in ET.parse('/tmp/results.xml').iter('testcase'):
        state = next((s for s in ('error', 'failure', 'skipped') if test.find(s) is not None), 'passed')
        rows.append([test.get('classname', ''), test.get('name', ''), state])
    Path('/tmp/result.json').write_text(json.dumps([version, int(time.monotonic()-start), rows]))
    return result.returncode


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
