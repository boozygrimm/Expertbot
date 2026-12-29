"""Process-local provider rotation. No settings, I/O or quota retries."""
from threading import Lock


def split_keys(value):
    return [part.strip() for part in value.split(',') if part.strip()]


class Rotation:
    def __init__(self, keys=()):
        self._keys = tuple(keys)
        self._position = 0
        self._lock = Lock()
        self.switches = 0
        self._last = None

    def take(self, keys=None):
        return self.take_numbered(keys)[1]

    def take_numbered(self, keys=None, *, eligible=None):
        # Bot settings may be replaced at runtime. Read the current pool on each call.
        pool = self._keys if keys is None else keys
        with self._lock:
            if not pool:
                return None, None
            index = self._position % len(pool)
            if eligible is not None:
                for _ in pool:
                    if eligible(pool[index].strip()):
                        break
                    index = (index + 1) % len(pool)
                else:
                    return None, None
            self._position = (index + 1) % len(pool)
            if self._last is not None and self._last != index:
                self.switches += 1
            self._last = index
            return index + 1, pool[index].strip()
