"""Reversible preview: fold only repeated archive headers between identical blocks."""
import json
import sqlite3
import sys
from pathlib import Path

from chronicle import timeline
from seams import audit


def preview(rows):
    text = ''.join(r['text'] for r in rows)
    starts = {r['ref']: len(text)-r['from_end']-len(r['text']) for r in rows}
    def locate(pair):
        return starts[pair[0]] + pair[1]

    cuts = []
    for hit in audit(rows):
        hit['insert'] = 'unknown'
        if 'length' in hit:
            a, b = locate(hit['left']), locate(hit['right'])
            n = hit['length']
            middle = text[a+n:b]
            if text[a:a+n] != text[b:b+n]:
                raise ValueError('source mismatch')
            if not middle.strip().replace('Loading earlier messages','').strip():
                hit['insert'] = 'interface_or_empty'
            elif len(middle)>=96 and text.startswith(middle) and len(middle)<=a:
                hit['insert'] = 'prefix'
                if not cuts or cuts[-1][1] <= a:
                    cuts.append((a+n,b+n))
            elif len(middle)>=96 and (text.find(middle,0,a+n)>=0 or text.find(middle,b)>=0):
                hit['insert'] = 'elsewhere'
        yield hit
    view = text
    for start,end in reversed(cuts):
        view = view[:start]+view[end:]
    restored = view
    for start,end in cuts:
        restored = restored[:start]+text[start:end]+restored[start:]
    if restored != text:
        raise ValueError('round trip failed')
    yield dict(cuts=cuts, view=view)


if __name__ == '__main__':
    db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri()+'?mode=ro', uri=True)
    rows = list(reversed(list(timeline(db,sys.argv[2]))))
    if not rows:
        raise SystemExit('unknown run')
    for record in preview(rows):
        print(json.dumps(record,ensure_ascii=False))
