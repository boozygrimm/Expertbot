"""Offline age envelopes for ExpertLab. Never print private keys or plaintext."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sys

import pyrage
from pyrage.x25519 import Identity, Recipient

import attic


def write_new(path, data):
    with path.open('xb') as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())


def private(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_mode & 0o077:
        raise ValueError('private file required')
    return Identity.from_str(path.read_text(encoding='ascii').strip())


def seal(root, recipients, dest):
    if not (root/'.attic/memory.sqlite').is_file():
        raise ValueError('missing source')
    with closing(attic.connect(root)) as db:
        db.execute('BEGIN')
        packet = attic.pack(db)
    payload = json.dumps(packet, ensure_ascii=False).encode()
    keys = [Recipient.from_str(key) for key in recipients]
    write_new(dest, pyrage.encrypt(payload, keys))


def receive(root, key, source, apply):
    payload = pyrage.decrypt(source.read_bytes(), [private(key)])
    packet = json.loads(payload.decode())
    with closing(attic.connect(root)) as db, db:
        db.execute('BEGIN IMMEDIATE')
        counts = attic.merge(db, packet)
        if not apply:
            db.rollback()
    return counts


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='action', required=True)
    for name in ('keygen', 'public', 'seal', 'inspect', 'receive'):
        cmd = commands.add_parser(name)
        if name != 'seal':
            cmd.add_argument('--key', required=True, type=Path)
        else:
            cmd.add_argument('--to', action='append', required=True)
        if name not in ('keygen', 'public'):
            cmd.add_argument('--root', required=True, type=Path)
            cmd.add_argument('file', type=Path)
    args = parser.parse_args()
    if args.action == 'keygen':
        identity = Identity.generate()
        write_new(args.key, (str(identity)+'\n').encode('ascii'))
        print(identity.to_public())
    elif args.action == 'public':
        print(private(args.key).to_public())
    elif args.action == 'seal':
        seal(args.root, args.to, args.file)
    else:
        print(json.dumps(receive(args.root, args.key, args.file, args.action == 'receive')))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        # Library diagnostics can include key material or memory contents.
        sys.exit('ExpertLab: операция не выполнена (' + type(error).__name__ + ')')
