"""Read-only seam report; offsets refer to original fragments, not cleaned text."""
from bisect import bisect_right
from difflib import SequenceMatcher
import json
import sqlite3
import sys
from pathlib import Path

from chronicle import timeline


def audit(rows, window=4096):
    starts = []
    pos = 0
    for row in rows:
        starts.append(pos)
        pos += len(row['text'])
    text = ''.join(row['text'] for row in rows)

    def address(offset):
        i = bisect_right(starts, offset)-1
        return [rows[i]['ref'], offset-starts[i]]

    for start, row in zip(starts, rows):
        if not row['gap_after']:
            continue
        edge = start + len(row['text'])
        left, right = text[max(0,edge-window):edge], text[edge:edge+window]
        # Short anchors avoid quadratic behaviour on repeated UI strings.
        width = 24
        def anchors(s):
            return [s[i:i+width] for i in range(len(s)-width+1)]
        match = SequenceMatcher(None, anchors(left), anchors(right)).find_longest_match()
        size = match.size+width-1 if match.size else 0
        report = dict(after=row['ref'], normalized=row['candidate'], kind='unresolved')
        if size >= 96:
            tail = len(left)-match.a-size
            report.update(kind='shifted' if tail or match.b else 'direct', length=size,
                          left=address(edge-len(left)+match.a), right=address(edge+match.b),
                          intervening=tail+match.b, displacement=size+tail+match.b)
        yield report


if __name__ == '__main__':
    db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri()+'?mode=ro', uri=True)
    for result in audit(list(reversed(list(timeline(db,sys.argv[2]))))):
        print(json.dumps(result))
