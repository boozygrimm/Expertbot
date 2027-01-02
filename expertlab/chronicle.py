"""Offline splint-3 single-part snapshots. Never discard ambiguous text."""
import hashlib
import json
import sqlite3
import sys
from pathlib import Path


def ingest(db, source):
    raw = source.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    meta, *rows = map(json.loads, raw.splitlines())
    run = meta['run']
    if not (meta['format']=='splint-3' and meta['parts']==meta['part']==1 and rows and run):
        raise ValueError('expected one complete part')
    for r in rows:
        if r['part'] != 1 or type(r['gap']) is not bool or not isinstance(r['text'], str) or not r['text']:
            raise ValueError('bad fragment')
    total = sum(len(r['text'].encode('utf-16-le'))//2 for r in rows)
    if total != meta['total'] or sum(r['gap'] for r in rows) != meta['gaps']:
        raise ValueError('counter mismatch')
    db.execute('CREATE TABLE IF NOT EXISTS fragments(run,num,body,gap,PRIMARY KEY(run,num))')
    db.execute('CREATE TABLE IF NOT EXISTS sources(sha PRIMARY KEY,run,n)')
    with db:
        db.execute('BEGIN IMMEDIATE')
        old = db.execute('SELECT body,gap FROM fragments WHERE run=? ORDER BY num',(run,)).fetchall()
        pairs = [(r['text'], r['gap']) for r in rows]
        n = min(len(old),len(rows))
        if old[:n] != pairs[:n]:
            raise ValueError('conflicting snapshot')
        db.executemany('INSERT INTO fragments VALUES (?,?,?,?)',
                       ((run,i,*pair) for i,pair in enumerate(pairs,1) if i>n))
        db.execute('INSERT OR IGNORE INTO sources VALUES (?,?,?)',(digest,run,len(rows)))
    return dict(run=run,sha256=digest,added=len(rows)-n,units=total,gaps=meta['gaps'])


def timeline(db, run):
    offset = 0
    following = ''
    for i, text, gap in db.execute('SELECT num,body,gap FROM fragments WHERE run=? ORDER BY num',(run,)):
        overlap = 0
        if gap:
            left = text.removesuffix('Loading earlier messages').rstrip()
            right = following.removeprefix('Loading earlier messages').lstrip()
            overlap = next((k for k in range(min(len(left),len(right)),31,-1)
                            if left.endswith(right[:k])),0)
        yield dict(ref=f'{run}:{i}', from_end=offset, gap_after=bool(gap), candidate=overlap, text=text)
        following = (text+following)[:8192]
        offset += len(text)


if __name__ == '__main__':
    import os
    os.umask(0o077)
    conn = sqlite3.connect(sys.argv[1])
    for path in sys.argv[2:]:
        result = ingest(conn,Path(path))
        print(json.dumps(result),file=sys.stderr)
    for entry in reversed(list(timeline(conn,result['run']))):
        print(json.dumps(entry,ensure_ascii=False))
