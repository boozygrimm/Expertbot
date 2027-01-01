"""Negative controls in disposable workers, never in a live newsroom."""
from pathlib import Path


def pytest_collection_finish(session):
    if Path.cwd() != Path('/work'):
        raise RuntimeError('Bench only')
    from news_prototype import editorial_meeting, editorial_worker

    original = editorial_meeting.plan

    def forget_repeats(*args, **kwargs):
        edits, extra, omitted = original(*args, **kwargs)
        return edits, extra, {k: v for k, v in omitted.items() if v != 'already_covered'}

    editorial_meeting.plan = forget_repeats
    editorial_worker.channel_memory = lambda root: (set(), [])
    editorial_worker.reviewed_documents = lambda candidates, decisions: {}
