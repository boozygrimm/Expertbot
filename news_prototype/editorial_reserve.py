"""Bounded local desk memory. No publishing or network access."""
from collections import deque
from datetime import timedelta
import re


def interleave(pending, discoveries):
    # Alternate new and waiting items within each lane; don't drain only the newest.
    for topic in list(dict.fromkeys([*pending, *discoveries])):
        regular, leads = pending[topic], discoveries[topic]
        merged = deque()
        turns = [0, 0]
        while regular or leads:
            for i, lane in ((1, leads), (0, regular), (0, regular)):
                if lane:
                    merged.append(lane.pop() if turns[i] % 2 else lane.popleft())
                    turns[i] += 1
        pending[topic] = merged


def identity(subject, url):
    # Never group two unnamed companies by a generic action and date alone.
    if re.fullmatch(r'(?i)(?:(?:китайский|американский|chinese|american|unknown|ai) )?(?:стартап|startup|company|компания|разработчик|developer)', subject):
        return url
    return subject


def remember(db, reasons, now):
    # A network failure or malformed model response is never a permanent veto.
    with db:
        db.execute('DELETE FROM editorial_holds WHERE until_at<=?', (now.timestamp(),))
        db.executemany('INSERT OR REPLACE INTO editorial_holds VALUES (?, ?, ?)',
            [(ref, reason, (now + timedelta(hours=hours)).timestamp()) for ref, reason in reasons.items()
             if (hours := {'suspicious_distribution': 24, 'unavailable': 1}.get(reason))])


def optional(docs, claims):
    """Only suppress redundant, uncited syndicated copies from the same publisher."""
    used = {ref for positions in claims.values() for ref in positions}
    ignored = set()
    for ref, doc in docs.items():
        if ref in used:
            continue
        for other in used:
            if other not in docs:
                continue
            for original, linked in ((ref, other), (other, ref)):
                if original in docs[linked].get('mirrors', ()):
                    ignored.add(ref)
    return ignored
