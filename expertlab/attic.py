"""Private, offline memory. JSON in/out; no model, network or shell."""
import argparse
import hashlib
from contextlib import closing
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import uuid


FIELDS = ('source', 'episode', 'quote', 'reflection', 'question')
SCHEMA = '''
CREATE TABLE IF NOT EXISTS memories (
 seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, recorded TEXT NOT NULL, source TEXT NOT NULL, episode TEXT NOT NULL,
 quote TEXT NOT NULL, reflection TEXT NOT NULL, question TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS excluded (id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS links (
 a TEXT REFERENCES memories(id) ON DELETE CASCADE, b TEXT REFERENCES memories(id) ON DELETE CASCADE,
 PRIMARY KEY(a,b), CHECK(a<b));
CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(body, tokenize='unicode61');
'''


def connect(root):
    directory = root / '.attic'
    if directory.is_symlink():
        raise ValueError('Ссылка вместо каталога памяти')
    directory.mkdir(mode=0o700, exist_ok=True)
    path = directory / 'memory.sqlite'
    if path.is_symlink() or directory.stat().st_mode & 0o077:
        raise ValueError('Нужен закрытый каталог .attic без ссылок')
    path.touch(mode=0o600, exist_ok=True)
    if path.stat().st_mode & 0o077:
        raise ValueError('Нужны права 0600 для базы')
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('PRAGMA secure_delete=ON')
    db.executescript(SCHEMA)
    return db


def words(text):
    return re.findall(r'[^\W_]+', text.casefold().replace('ё', 'е'))


def put(db, data, key=None, recorded=None, edit=False):
    if not isinstance(data, dict) or data.keys() - set(FIELDS):
        raise ValueError('Неизвестные поля записи')
    values = [data.get(f, '') for f in FIELDS]
    if not all(isinstance(v, str) for v in values) or not values[0].strip() or not any(v.strip() for v in values[1:]):
        raise ValueError('Нужны источник и хотя бы одно текстовое поле')
    if key is None:
        key = uuid.uuid4().hex
        recorded = datetime.now(timezone.utc).isoformat()
    if not re.fullmatch('[a-f0-9]{32}', key):
        raise ValueError('Неверный ID')
    if edit:
        old = db.execute('SELECT rowid FROM memories WHERE id=?', (key,)).fetchone()
        if not old:
            raise ValueError('Нет такой записи')
        rowid = old[0]
        db.execute('UPDATE memories SET source=?,episode=?,quote=?,reflection=?,question=? WHERE id=?', (*values,key))
        db.execute('DELETE FROM words WHERE rowid=?', (rowid,))
    else:
        datetime.fromisoformat(recorded)
        rowid = db.execute('INSERT INTO memories(id,recorded,source,episode,quote,reflection,question) VALUES (?,?,?,?,?,?,?)', (key, recorded, *values)).lastrowid
    db.execute('INSERT INTO words(rowid,body) VALUES(?,?)', (rowid, ' '.join(words(' '.join(values)))))
    return key


def link(db, a, b):
    db.execute('INSERT INTO links VALUES (?,?) ON CONFLICT DO NOTHING', sorted((a,b)))


def entry(db, key):
    row = db.execute('SELECT id,recorded,source,episode,quote,reflection,question FROM memories WHERE id=?', (key,)).fetchone()
    if row is None:
        raise ValueError('Нет такой записи')
    related = db.execute('SELECT b FROM links WHERE a=? UNION SELECT a FROM links WHERE b=?', (key,key))
    return dict(row, related=[r[0] for r in related])


def recall(db, query, limit=5):
    # Prefix matching for inflected words; never interpret user input as FTS syntax.
    terms = list(dict.fromkeys(words(query)))
    if not terms:
        raise ValueError('Нужны слова для поиска')
    match = ' OR '.join('"'+t+'"*' for t in terms)
    rows = db.execute('''SELECT m.id FROM words JOIN memories m ON m.rowid=words.rowid
                         WHERE words MATCH ? ORDER BY rank, recorded DESC, m.id LIMIT ?''', (match, limit))
    return [entry(db, r[0]) for r in rows]


def remember(db, data):
    # A missing endpoint must roll back the new memory too.
    related = data.get('related', [])
    if not isinstance(related, list) or not all(isinstance(k, str) for k in related):
        raise ValueError('Ожидается список ID')
    if isinstance(data.get('source'), str) and data['source'].startswith('corrects:'):
        target = correction_target(data['source'])
        if not target or target not in related:
            raise ValueError('Поправке нужна явная связь с исходной записью')
    key = put(db, {k: v for k, v in data.items() if k != 'related'})
    for other in related:
        link(db, key, other)
    return key


def correction_target(source):
    match = re.fullmatch(r'corrects:([0-9a-f]{32}) (\S.*)', source, re.S)
    return match.group(1) if match else None


def corrections(db, row):
    """Only explicit directed annotations, never infer from ordinary links."""
    prefix = 'corrects:'+row['id']+' '
    linked = set(row['related'])
    for key, source in db.execute('SELECT id,source FROM memories WHERE substr(source,1,?)=? ORDER BY recorded,id',
                                  (len(prefix), prefix)):
        if key in linked and correction_target(source)==row['id']:
            yield key


def trail(db, query):
    """Explicit links only. Direct hits first, then shortest paths up to two hops."""
    hits = recall(db, query)
    queue = [(row, [row['id']]) for row in hits]
    seen = {row['id'] for row in hits}
    index = 0
    while index < len(queue):
        row, path = queue[index]
        index += 1
        updates = list(corrections(db, row))
        item = dict(memory=row, path=path, match='text' if len(path)==1 else 'link')
        if updates:
            item['review_required'] = updates
        yield item
        if len(path) == 3:
            continue
        for other in updates + row['related']:
            if len(queue) >= 12:
                break
            if other not in seen:
                seen.add(other)
                queue.append((entry(db, other), path + [other]))


def forget(db, key):
    entry(db, key)
    db.execute('INSERT INTO excluded VALUES (?)', (key,))
    db.execute('DELETE FROM words WHERE rowid=(SELECT rowid FROM memories WHERE id=?)', (key,))
    db.execute('DELETE FROM memories WHERE id=?', (key,))
    db.execute("INSERT INTO words(words) VALUES('optimize')")


def sync(db, root):
    folder = root/'research'
    if not folder.is_dir() or folder.is_symlink():
        raise ValueError('Нет каталога журнала')
    count = 0
    for path in sorted(folder.glob('*.json')):
        if not path.is_file() or path.is_symlink():
            raise ValueError('Нужен обычный файл журнала')
        item = json.loads(path.read_text(encoding='utf8'))
        if item['id'] != path.stem:
            raise ValueError('ID журнала не совпадает')
        key = uuid.uuid5(uuid.NAMESPACE_URL, 'expertlab:workshop:'+item['id']).hex
        if db.execute('SELECT 1 FROM memories WHERE id=? UNION SELECT 1 FROM excluded WHERE id=?',(key,key)).fetchone():
            continue
        put(db, dict(source='workshop:'+item['id'], question=item['question'],
                     episode=f"{item['project']} {item['sha']} {item['outcome']}: {item['finding']}",
                     reflection=item['next_step']), key, item['recorded'])
        count += 1
    return count


def restore(db, lines):
    if db.execute('SELECT 1 FROM memories UNION SELECT 1 FROM excluded LIMIT 1').fetchone():
        raise ValueError('Восстановление только в пустую базу')
    edges = []
    for line in lines:
        data = json.loads(line)
        if set(data) == {'excluded'} and re.fullmatch('[a-f0-9]{32}', data['excluded']):
            db.execute('INSERT INTO excluded VALUES (?)', (data['excluded'],))
            continue
        key = data.pop('id')
        related = data.pop('related')
        if not isinstance(related, list):
            raise ValueError('Неверный список связей')
        edges.extend((key, other) for other in related)
        recorded = data.pop('recorded')
        put(db, data, key, recorded)
    if db.execute('SELECT 1 FROM excluded JOIN memories USING(id)').fetchone():
        raise ValueError('Запись одновременно удалена и сохранена')
    for pair in edges:
        link(db, *pair)


def snapshot(db):
    for row in db.execute('SELECT id FROM memories ORDER BY recorded,id'):
        yield entry(db, row[0])
    for row in db.execute('SELECT id FROM excluded ORDER BY id'):
        yield {'excluded': row[0]}


def pack(db):
    body = json.dumps(list(snapshot(db)), ensure_ascii=False, separators=(',', ':'))
    return {'format': 'attic-1', 'sha256': hashlib.sha256(body.encode()).hexdigest(), 'body': body}


def merge(db, packet):
    if packet['format'] != 'attic-1' or hashlib.sha256(packet['body'].encode()).hexdigest() != packet['sha256']:
        raise ValueError('Неизвестный формат или повреждённый пакет')
    rows = json.loads(packet['body'])
    if not isinstance(rows, list):
        raise ValueError('Ожидается список записей')
    # Validate independently: a local ID must not mask a missing packet endpoint.
    with closing(sqlite3.connect(':memory:')) as incoming:
        incoming.row_factory = sqlite3.Row
        incoming.execute('PRAGMA foreign_keys=ON')
        incoming.executescript(SCHEMA)
        restore(incoming, map(json.dumps, rows))
        pending = []
        edges = []
        for row in snapshot(incoming):
            if 'excluded' in row:
                key = row['excluded']
                if db.execute('SELECT 1 FROM memories WHERE id=?', (key,)).fetchone():
                    raise ValueError('Конфликт удаления: ' + key)
                db.execute('INSERT OR IGNORE INTO excluded VALUES (?)', (key,))
                continue
            key = row['id']
            if db.execute('SELECT 1 FROM excluded WHERE id=?', (key,)).fetchone():
                raise ValueError('Конфликт удаления: ' + key)
            edges.extend((key, other) for other in row.pop('related') if key < other)
            if db.execute('SELECT 1 FROM memories WHERE id=?', (key,)).fetchone():
                local = entry(db, key)
                local.pop('related')
                if local != row:
                    raise ValueError('Разные версии записи: ' + key)
            else:
                pending.append(row)
        for row in pending:
            key, recorded = row.pop('id'), row.pop('recorded')
            put(db, row, key, recorded)
        before = db.total_changes
        for pair in edges:
            link(db, *pair)
        return {'added': len(pending), 'links': db.total_changes - before}


def emit(value):
    print(json.dumps(value, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, required=True)
    cmds = parser.add_subparsers(dest='action', required=True)
    for name in ('remember','sync','export','restore','pack','merge','inspect'):
        cmds.add_parser(name)
    for name in ('show','replace','forget','link'):
        cmd = cmds.add_parser(name)
        cmd.add_argument('id')
        if name == 'link':
            cmd.add_argument('other')
    for name in ('recall', 'trail'):
        cmds.add_parser(name).add_argument('query')
    args = parser.parse_args()
    action = args.action
    os.umask(0o077)
    with closing(connect(args.root)) as db, db:
        if action == 'remember':
            key = remember(db, json.load(sys.stdin))
            db.commit()
            emit(key)
        elif action == 'replace':
            put(db, json.load(sys.stdin), args.id, edit=True)
        elif action == 'show':
            emit(entry(db, args.id))
        elif action in ('recall', 'trail'):
            db.execute('BEGIN')
            search = trail if action == 'trail' else recall
            for row in search(db, args.query):
                emit(row)
        elif action == 'link':
            link(db, args.id, args.other)
        elif action == 'forget':
            forget(db, args.id)
        elif action == 'sync':
            emit({'added': sync(db, args.root)})
        elif action == 'export':
            db.execute('BEGIN')
            for row in snapshot(db):
                emit(row)
        elif action == 'pack':
            db.execute('BEGIN')
            emit(pack(db))
        elif action in ('inspect', 'merge'):
            packet = json.load(sys.stdin)
            db.execute('BEGIN IMMEDIATE')
            result = merge(db, packet)
            if action == 'inspect':
                db.rollback()
            else:
                db.commit()
            emit(result)
        elif action == 'restore':
            restore(db, sys.stdin)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, AttributeError, sqlite3.Error) as exc:
        sys.exit(f'Чердак: {exc}')
