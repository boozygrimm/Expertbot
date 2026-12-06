"""Cleanup helpers for tests exercising the shared video/news job slot."""

import time


def wait_for_worker_idle(store, timeout=10.0):
    """Wait until the actual worker has stopped touching its temporary files."""
    deadline = time.monotonic() + timeout
    while True:
        with store.lock:
            active = store.active
        if active is None:
            return
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise AssertionError(f'worker did not finish job {active!r} during teardown')
        time.sleep(min(0.01, remaining))
