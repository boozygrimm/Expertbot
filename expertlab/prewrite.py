"""Private, append-only turn receipts. Never treat a draft as a sent message."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys


def record(db, turn, phase, text):
    if not turn.strip() or phase not in ('user','prepared','observed') or not text.strip():
        raise ValueError('invalid entry')
    with db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS journal(turn TEXT, phase TEXT, body TEXT, PRIMARY KEY(turn,phase))')
        data = dict(db.execute('SELECT phase,body FROM journal WHERE turn=?',(turn,)))
        if phase in data and data[phase] != text:
            raise ValueError('conflicting replay')
        if phase != 'user' and 'user' not in data:
            raise ValueError('missing user')
        if phase == 'observed' and 'prepared' not in data:
            raise ValueError('missing draft')
        db.execute('INSERT OR IGNORE INTO journal VALUES (?,?,?)',(turn,phase,text))
        data[phase] = text
    state = 'pending' if 'prepared' in data else 'received'
    if 'observed' in data:
        state = 'equal' if data['prepared']==data['observed'] else 'different'
    return dict(turn=turn,state=state,messages=data)


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument('db',type=Path)
    parser.add_argument('turn')
    parser.add_argument('phase')
    args = parser.parse_args()
    if args.db.is_symlink() or args.db.parent.stat().st_mode & 0o077:
        parser.error('use private directory')
    args.db.touch(mode=0o600,exist_ok=True)
    if args.db.stat().st_mode & 0o077:
        parser.error('use private database')
    result = record(sqlite3.connect(args.db),args.turn,args.phase,sys.stdin.buffer.read().decode())
    packet = (json.dumps(result,ensure_ascii=False,sort_keys=True)+'\n').encode()
    print(hashlib.sha256(packet).hexdigest(),len(packet),file=sys.stderr)
    sys.stdout.buffer.write(packet)
