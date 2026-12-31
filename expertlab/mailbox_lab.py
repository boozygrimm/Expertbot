"""Offline authenticated recall exchange. No network or remote command execution."""
import argparse
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import time
import uuid

import pyrage
from pyrage.x25519 import Recipient

import attic
import parcel


def ssh(args, body):
    return subprocess.run(['ssh-keygen', '-Y', *args], input=body, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, check=True, timeout=10).stdout


def seal(home, kind, data):
    body = json.dumps(data, ensure_ascii=False).encode()
    signature = ssh(['sign', '-f', home/'sign', '-n', 'expertlab-v1-'+kind], body)
    peer = Recipient.from_str((home/'peer.agepub').read_text().strip())
    return pyrage.encrypt(signature+b'\0'+body, [peer])


def open_letter(home, kind, raw):
    signature, body = pyrage.decrypt(raw, [parcel.private(home/'identity')]).split(b'\0', 1)
    with tempfile.NamedTemporaryFile() as f:
        f.write(signature)
        f.flush()
        ssh(['verify', '-f', home/'allowed', '-I', 'peer', '-n', 'expertlab-v1-'+kind,
             '-s', f.name], body)
    return json.loads(body)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def request(home, query):
    if not query.strip() or len(query) > 512:
        raise ValueError('invalid query')
    return seal(home, 'recall', {'id': uuid.uuid4().hex, 'query': query, 'sent': int(time.time())})


def answer(home, root, raw):
    msg = open_letter(home, 'recall', raw)
    if set(msg) != {'query','id','sent'} or uuid.UUID(msg['id']).hex != msg['id']:
        raise ValueError('invalid schema')
    if not isinstance(msg['query'], str) or len(msg['query']) > 512:
        raise ValueError('invalid query')
    path = root/'.attic/memory.sqlite'
    if not path.is_file() or path.is_symlink() or path.parent.is_symlink():
        raise ValueError('missing notebook')
    with closing(sqlite3.connect(home/'receipts.sqlite')) as db, db:
        db.execute('CREATE TABLE IF NOT EXISTS replies(id TEXT PRIMARY KEY, digest TEXT, reply BLOB)')
        db.execute('BEGIN IMMEDIATE')
        old = db.execute('SELECT digest,reply FROM replies WHERE id=?', (msg['id'],)).fetchone()
        if old:
            if old[0] != digest(raw):
                raise ValueError('changed request')
            return old[1]
        if not -60 <= time.time()-msg['sent'] <= 86400:
            raise ValueError('expired request')
        with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True)) as notebook:
            notebook.row_factory = sqlite3.Row
            notebook.execute('BEGIN')
            rows = attic.recall(notebook, msg['query'])
        reply = seal(home, 'result', {'request': digest(raw), 'rows': rows})
        db.execute('INSERT INTO replies VALUES (?,?,?)', (msg['id'], digest(raw), reply))
        return reply


def read(home, raw, reply):
    result = open_letter(home, 'result', reply)
    if result['request'] != digest(raw):
        raise ValueError('wrong reply')
    return result['rows']


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--home', type=Path, required=True)
    parser.add_argument('--root', type=Path)
    parser.add_argument('action', choices=['ask','answer','read'])
    parser.add_argument('letter', type=Path)
    parser.add_argument('reply', type=Path, nargs='?')
    args = parser.parse_args()
    home = args.home
    if home.is_symlink() or not home.is_dir() or home.stat().st_mode & 0o077:
        raise ValueError('private directory required')
    if args.action == 'ask':
        parcel.write_new(args.letter, request(home, sys.stdin.read().strip()))
    elif args.action == 'answer':
        parcel.write_new(args.reply, answer(home, args.root, args.letter.read_bytes()))
    else:
        attic.emit(read(home, args.letter.read_bytes(), args.reply.read_bytes()))


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        sys.exit('ExpertLab: письмо не обработано ('+type(exc).__name__+')')
