"""Offline paired snapshot. Only two logical exports, never the entire VM."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile

import attic
import cards


def snapshot(root):
    home = root/'.attic'
    path = home/'memory.sqlite'
    if any(p.is_symlink() or p.stat().st_mode & 0o077 for p in (home, path)):
        raise ValueError('private sources only')
    with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute('BEGIN')
        db.execute('SELECT id FROM memories LIMIT 1').fetchone()
        journal = cards.registry(home/'cards.sqlite', {'op':'export'})
        return dict(format='continuity-1', memory=attic.pack(db), journal=journal)


def restore(packet, target):
    if packet['format'] != 'continuity-1':
        raise ValueError('unknown format')
    cards.unpack(packet['journal'])
    target.mkdir(mode=0o700)
    with closing(attic.connect(target)) as db, db:
        attic.restore(db, map(json.dumps,json.loads(packet['memory']['body'])))
    cards.registry(target/'.attic/cards.sqlite', dict(op='restore',snapshot=packet['journal']))
    if snapshot(target) != packet:
        raise ValueError('round trip mismatch')
    rows = json.loads(packet['memory']['body'])
    return dict(memories=sum('id' in r for r in rows),excluded=sum('excluded' in r for r in rows),
                events=len(packet['journal']['events']))


def seal(root, recipients, dest):
    import parcel
    packet = snapshot(root)
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        counts = restore(packet,Path(tmp)/'check')
    keys = [parcel.Recipient.from_str(k) for k in recipients]
    if not keys:
        raise ValueError('missing recipient')
    parcel.write_new(dest,parcel.pyrage.encrypt(json.dumps(packet,ensure_ascii=False).encode(),keys))
    return counts


def recover(source, key, target):
    import parcel
    raw = parcel.pyrage.decrypt(source.read_bytes(),[parcel.private(key)])
    return restore(json.loads(raw),target)


def main():
    os.umask(0o077)
    cli = argparse.ArgumentParser(description=__doc__)
    group = cli.add_mutually_exclusive_group(required=True)
    group.add_argument('--to',action='append')
    group.add_argument('--key',type=Path)
    cli.add_argument('root',type=Path)
    cli.add_argument('archive',type=Path)
    args = cli.parse_args()
    result = (seal(args.root,args.to,args.archive) if args.to else
              recover(args.archive,args.key,args.root))
    print(json.dumps(result))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        sys.exit('ExpertLab: операция не выполнена ('+type(error).__name__+')')
