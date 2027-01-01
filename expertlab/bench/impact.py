"""Opt-in function-entry census for the sequential Python 3.12 bench only."""
import json
from pathlib import Path
import sys

from tests._impact import CONTRACTS

ROOT = Path.cwd()
WATCH = {str(ROOT / path): path for path in CONTRACTS}
HITS = {path: set() for path in CONTRACTS}
current = None


def record(code, offset):
    path = WATCH.get(code.co_filename)
    if not path or code.co_name == '<module>':
        return sys.monitoring.DISABLE
    if current:
        HITS[path].add(current)


def pytest_sessionstart(session):
    monitor = sys.monitoring
    tool = monitor.PROFILER_ID
    monitor.use_tool_id(tool, 'expertlab-impact')
    monitor.register_callback(tool, monitor.events.PY_START, record)
    monitor.set_events(tool, monitor.events.PY_START)


def pytest_runtest_logstart(nodeid, location):
    global current
    current = nodeid.split('::', 1)[0]


def pytest_runtest_logfinish(nodeid, location):
    global current
    current = None


def pytest_sessionfinish(session, exitstatus):
    monitor = sys.monitoring
    tool = monitor.PROFILER_ID
    monitor.set_events(tool, 0)
    monitor.register_callback(tool, monitor.events.PY_START, None)
    monitor.free_tool_id(tool)
    Path('/tmp/impact.json').write_text(json.dumps({p: sorted(files) for p, files in HITS.items()}))
