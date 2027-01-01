"""Project intentions: append-only SQLite journal, also used by the isolated relay."""
import base64
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import zlib


STATES = 'idea wish agreed research active review deferred blocked done cancelled'.split()
CLOSED = {'done', 'cancelled'}
DEFAULTS = dict(status='idea', priority='unset', depends=[], memories=[], links=[], quote='',
                due='', reason='', evidence='', autonomous=False, origin_date='')
REQUIRED = {'title', 'area', 'description', 'source', 'author', 'accept'}


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def validate(card, current, number):
    if set(card) != REQUIRED | DEFAULTS.keys():
        raise ValueError('unknown or missing field')
    for key in REQUIRED | {'priority', 'status', 'quote', 'due', 'reason', 'evidence', 'origin_date'}:
        value = card[key]
        if not isinstance(value, str) or len(value) > 2000 or (key in REQUIRED and not value.strip()):
            raise ValueError(key)
    for key in ('due', 'origin_date'):
        if card[key] and datetime.strptime(card[key], '%Y-%m-%d').date().isoformat() != card[key]:
            raise ValueError(key)
    if card['status'] not in STATES or card['author'] not in ('owner', 'agent', 'project'):
        raise ValueError('status or author')
    if card['priority'] not in ('unset', 'low', 'normal', 'high') or type(card['autonomous']) is not bool:
        raise ValueError('priority or autonomous')
    if card['status'] in ('blocked', 'deferred', 'cancelled') and not card['reason'].strip():
        raise ValueError('reason required')
    if card['status'] == 'done' and not card['evidence'].strip():
        raise ValueError('evidence required')
    for field in ('links', 'memories', 'depends'):
        items = card[field]
        if not isinstance(items, list) or len(items) != len(set(items)):
            raise ValueError(field)
    if not all(isinstance(x, str) and x.strip() for x in card['links']):
        raise ValueError('links')
    if not all(re.fullmatch('[0-9a-f]{32}', x) for x in card['memories']):
        raise ValueError('memories')
    if not all(type(n) is int and n in current for n in card['depends']):
        raise ValueError('missing dependency')
    pending, seen = list(card['depends']), set()
    while pending:
        dep = pending.pop()
        if dep == number:
            raise ValueError('dependency cycle')
        if dep not in seen:
            seen.add(dep)
            pending.extend(current[dep]['card']['depends'])


def replay(events):
    current, deliveries = {}, set()
    for event in events:
        if set(event) != {'id', 'version', 'key', 'at', 'card', 'digest'}:
            raise ValueError('bad event')
        n, key = event['id'], event['key']
        if type(n) is not int or not 1 <= n <= len(current)+1:
            raise ValueError('bad id')
        if type(event['version']) is not int or event['version'] != current.get(n, {}).get('version', 0)+1:
            raise ValueError('version gap')
        if key in deliveries or not re.fullmatch(r'[A-Za-z0-9_.:-]{1,96}', key):
            raise ValueError('bad delivery')
        if not re.fullmatch('[a-f0-9]{64}', event['digest']):
            raise ValueError('bad digest')
        if not datetime.fromisoformat(event['at']).tzinfo:
            raise ValueError('missing timezone')
        validate(event['card'], current, n)
        current[n] = event
        deliveries.add(key)
    return current


def change(events, data, at):
    if set(data) not in ({'key', 'fields'}, {'key', 'fields', 'id', 'version'}):
        raise ValueError('expected key, fields and optionally id + version')
    key, fields = data['key'], data['fields']
    if not isinstance(fields, dict) or not fields:
        raise ValueError('empty patch')
    digest = hashlib.sha256(encode(data).encode()).hexdigest()
    for old in events:
        if old['key'] == key:
            if old['digest'] != digest:
                raise ValueError('delivery conflict')
            return old
    current = replay(events)
    n = data.get('id', len(current)+1)
    if 'id' in data:
        if type(data['version']) is not int or current[n]['version'] != data['version']:
            raise ValueError('stale version')
        base = current[n]['card']
    else:
        base = DEFAULTS
    entry = dict(id=n, version=data.get('version', 0)+1, key=key, at=at, digest=digest, card=base | fields)
    replay(events + [entry])
    events.append(entry)
    return entry


def card_snapshot(events):
    return dict(format=1, events=events, sha256=hashlib.sha256(encode(events).encode()).hexdigest())


def unpack(payload):
    events = payload['events']
    if not isinstance(events, list) or payload != card_snapshot(events):
        raise ValueError('invalid snapshot')
    replay(events)
    return events


def registry(path, request, seed=None):
    op = request['op']
    writing = op in ('seed', 'change', 'restore')
    if path.is_symlink() or (path.exists() and (not path.is_file() or path.stat().st_mode & 0o077)):
        raise ValueError('private regular file required')
    if not path.exists() and op in ('seed', 'restore', 'change'):
        try:
            os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
        except FileExistsError:
            pass
    uri = path.resolve().as_uri() + ('?mode=rw' if writing else '?mode=ro')
    with closing(sqlite3.connect(uri, uri=True)) as db, db:
        db.execute('BEGIN IMMEDIATE' if writing else 'BEGIN')
        if writing:
            db.execute('CREATE TABLE IF NOT EXISTS journal (seq INTEGER PRIMARY KEY, event TEXT NOT NULL)')
        events = [json.loads(row[0]) for row in db.execute('SELECT event FROM journal ORDER BY seq')]
        old_len = len(events)
        at = datetime.now(timezone.utc).isoformat()
        if op == 'seed':
            if not seed:
                raise ValueError('missing seed')
            if events and events[0]['key'] != 'initial.1':
                raise ValueError('seed requires empty journal')
            for n, fields in enumerate(seed, 1):
                item = change(events, dict(key=f'initial.{n}', fields=fields), at)
                if item['id'] != n:
                    raise ValueError('unexpected seed numbering')
        elif op == 'change':
            if request['data']['key'].startswith('initial.'):
                raise ValueError('reserved key')
            item = change(events, request['data'], at)
        elif op == 'restore':
            if events:
                raise ValueError('restore only into empty journal')
            events = unpack(request['snapshot'])
        elif op == 'export':
            return card_snapshot(events)
        elif op == 'page':
            raw = encode(card_snapshot(events)).encode()
            token = hashlib.sha256(raw).hexdigest()
            page = request.get('page', 0)
            if type(page) is not int or page < 0 or (page and request.get('token') != token):
                raise ValueError('invalid page or changed journal')
            packed = base64.b64encode(zlib.compress(raw)).decode()
            chunk = packed[page*18000:(page+1)*18000]
            if not chunk:
                raise ValueError('page out of range')
            return dict(token=token, chunk=chunk, more=(page+1)*18000 < len(packed))
        else:
            raise ValueError('unknown operation')
        db.executemany('INSERT INTO journal(event) VALUES (?)', [(encode(e),) for e in events[old_len:]])
        result = dict(cards=len(replay(events)), events=len(events), added=len(events)-old_len)
        if op == 'change':
            result.update(id=item['id'], version=item['version'])
        return result


def download(fetch):
    chunks, token = [], None
    while True:
        page = fetch(dict(op='page', page=len(chunks), token=token))
        token = token or page['token']
        if token != page['token']:
            raise ValueError('changed journal')
        chunks.append(page['chunk'])
        if not page['more']:
            break
    raw = zlib.decompress(base64.b64decode(''.join(chunks), validate=True))
    if hashlib.sha256(raw).hexdigest() != token:
        raise ValueError('snapshot mismatch')
    return json.loads(raw)


def card_client():
    import argparse
    import subprocess
    import sys
    from datetime import timedelta
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    where = parser.add_mutually_exclusive_group(required=True)
    where.add_argument('--db', type=Path)
    where.add_argument('--remote', action='store_true')
    parser.add_argument('command', choices=['seed','list','show','history','change','export','restore'])
    parser.add_argument('--id', type=int)
    for name in ('area','author','priority','status','search'):
        parser.add_argument('--'+name)
    for name in ('all','calendar','autonomous','ready','json'):
        parser.add_argument('--'+name, action='store_true')
    parser.add_argument('--days', type=int)
    parser.add_argument('--offset', type=int, default=0)
    parser.add_argument('--limit', type=int)
    args = parser.parse_args()

    def fetch(request):
        if args.remote:
            return json.loads(subprocess.check_output([sys.executable, str(Path(__file__).with_name('post.py')), 'cards'],
                                                      input=encode(request), text=True))
        if request['op'] == 'seed':
            from cards_seed import inventory
            return registry(args.db, request, inventory())
        return registry(args.db, request)

    cmd = args.command
    if cmd in ('seed','change','restore'):
        request = dict(op=cmd)
        if cmd == 'restore':
            if args.remote:
                parser.error('restore only into a separate local database')
            request['snapshot'] = json.load(sys.stdin)
        if cmd == 'change':
            request['data'] = json.load(sys.stdin)
        print(encode(fetch(request)))
        return
    data = download(fetch) if args.remote else fetch(dict(op='export'))
    events = unpack(data)
    if cmd == 'export':
        print(encode(data))
        return
    current = replay(events)
    if cmd == 'show':
        if args.id not in current:
            parser.error('provide an existing --id')
        print(json.dumps(current[args.id], ensure_ascii=False, indent=2))
        return
    if args.offset < 0 or any(x is not None and x < 1 for x in (args.limit, args.days)):
        parser.error('invalid range')
    since = datetime.now(timezone.utc)-timedelta(days=args.days) if args.days else None
    matches = []
    for e in events if cmd == 'history' else current.values():
        c = e['card']
        if args.id is not None and args.id != e['id']:
            continue
        if since and datetime.fromisoformat(e['at']) < since:
            continue
        if cmd == 'list' and not (args.all or args.status) and c['status'] in CLOSED:
            continue
        if any(getattr(args,k) and getattr(args,k).casefold() != c[k].casefold()
               for k in ('area','author','priority','status')):
            continue
        if args.search and args.search.casefold() not in encode(c).casefold():
            continue
        if args.calendar and not c['due'] or args.autonomous and not c['autonomous']:
            continue
        waiting = [n for n in c['depends'] if current[n]['card']['status'] != 'done']
        if args.ready and (waiting or c['status'] not in ('agreed','active','research')):
            continue
        matches.append(dict(e, waiting_now=waiting))
    if args.calendar:
        matches.sort(key=lambda e:e['card']['due'])
    rows = matches[args.offset:][:args.limit]
    if args.json:
        print(encode(dict(total=len(matches), rows=rows)))
    else:
        print(f'Всего: {len(matches)}, показано: {len(rows)}')
        for e in rows:
            c = e['card']
            print(e['id'], e['at'][:10], c['area'], c['status'], c['title'], c['due'],
                  'ждёт '+str(e['waiting_now']) if e['waiting_now'] else '')


if __name__ == '__main__':
    card_client()
