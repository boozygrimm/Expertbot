"""Publication and event revisions for the newspaper. No legacy reads, AI or delivery.

A canonical URL identifies a publication, not an event. Multiple feeds can
report the same revision. Content referenced by revision ID never changes;
only the set of reporting sources and observation times can grow.
"""
from datetime import date, datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
import hashlib
import json
import sqlite3
from contextlib import closing, contextmanager

from news_prototype import article_fetch, news_sources, owner_discovery


_EVENT_SCHEMA = """
CREATE TABLE IF NOT EXISTS event_versions (
    event_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK(version > 0),
    headline TEXT NOT NULL,
    topic TEXT NOT NULL CHECK(topic IN ('science', 'technology', 'games', 'humor', 'github', 'ai')),
    recorded_at TEXT NOT NULL,
    PRIMARY KEY (event_id, version)
) WITHOUT ROWID;
"""


@contextmanager
def open_store(path, *, max_bytes: int | None = None):
    """Open a local database for one synchronous worker, never across threads."""
    with closing(sqlite3.connect(path, isolation_level='IMMEDIATE')) as db:
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys = ON')
        if max_bytes is not None:
            page = db.execute('PRAGMA page_size').fetchone()[0]
            if type(max_bytes) is not int or max_bytes < page:
                raise ValueError('Неверный лимит SQLite')
            pages = max_bytes // page
            if db.execute(f'PRAGMA max_page_count={pages}').fetchone()[0] > pages:
                raise ValueError('Файл уже превышает лимит SQLite')
        db.executescript(f"""
            BEGIN IMMEDIATE;
            CREATE TABLE IF NOT EXISTS publications (
                revision TEXT PRIMARY KEY NOT NULL,
                url TEXT NOT NULL,
                original_url TEXT NOT NULL,
                published_at TEXT NOT NULL,
                title TEXT NOT NULL,
                summary TEXT NOT NULL,
                first_seen_at TEXT NOT NULL,
                last_seen_at TEXT NOT NULL CHECK(last_seen_at >= first_seen_at)
            );
            CREATE INDEX IF NOT EXISTS publication_history ON publications(url, first_seen_at DESC, revision);
            CREATE INDEX IF NOT EXISTS publication_dates ON publications(published_at DESC, revision);
            CREATE INDEX IF NOT EXISTS publication_retention ON publications(last_seen_at, revision);
            CREATE TABLE IF NOT EXISTS publication_sources (
                revision TEXT NOT NULL REFERENCES publications(revision) ON DELETE CASCADE,
                source_id TEXT NOT NULL,
                PRIMARY KEY (revision, source_id)
            ) WITHOUT ROWID;
            {_EVENT_SCHEMA}
            CREATE TABLE IF NOT EXISTS event_publications (
                event_id TEXT NOT NULL,
                version INTEGER NOT NULL,
                revision TEXT NOT NULL REFERENCES publications(revision),
                PRIMARY KEY (event_id, version, revision),
                FOREIGN KEY (event_id, version) REFERENCES event_versions(event_id, version)
            ) WITHOUT ROWID;
            CREATE INDEX IF NOT EXISTS events_by_publication ON event_publications(revision);
            CREATE TABLE IF NOT EXISTS event_claims (
                event_id TEXT NOT NULL,
                version INTEGER NOT NULL,
                claim_no INTEGER NOT NULL,
                statement TEXT NOT NULL,
                PRIMARY KEY (event_id, version, claim_no),
                FOREIGN KEY (event_id, version) REFERENCES event_versions(event_id, version)
            ) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS claim_evidence (
                event_id TEXT NOT NULL,
                version INTEGER NOT NULL,
                claim_no INTEGER NOT NULL,
                revision TEXT NOT NULL,
                stance TEXT NOT NULL CHECK(stance IN ('supports', 'contradicts')),
                PRIMARY KEY (event_id, version, claim_no, revision),
                FOREIGN KEY (event_id, version, claim_no) REFERENCES event_claims(event_id, version, claim_no),
                FOREIGN KEY (event_id, version, revision) REFERENCES event_publications(event_id, version, revision)
            ) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS editions (
                id INTEGER PRIMARY KEY,
                owner INTEGER NOT NULL,
                day TEXT NOT NULL,
                slot TEXT NOT NULL CHECK(slot IN ('morning','evening')),
                scheduled_at TEXT NOT NULL,
                UNIQUE(owner, day, slot)
            );
            CREATE INDEX IF NOT EXISTS archive_dates ON editions(owner, scheduled_at DESC);
            CREATE TABLE IF NOT EXISTS edition_parts (
                id INTEGER PRIMARY KEY,
                edition INTEGER NOT NULL REFERENCES editions(id),
                position INTEGER NOT NULL,
                body TEXT NOT NULL,
                UNIQUE(edition, position),
                UNIQUE(edition, id)
            );
            CREATE TABLE IF NOT EXISTS edition_items (
                edition INTEGER NOT NULL,
                part INTEGER NOT NULL,
                position INTEGER NOT NULL,
                event_id TEXT NOT NULL,
                version INTEGER NOT NULL,
                PRIMARY KEY (edition, event_id),
                UNIQUE(part, position),
                FOREIGN KEY (edition, part) REFERENCES edition_parts(edition, id),
                FOREIGN KEY (event_id, version) REFERENCES event_versions(event_id, version)
            );
            CREATE INDEX IF NOT EXISTS event_history ON edition_items(event_id, version);
            CREATE VIRTUAL TABLE IF NOT EXISTS archive_search USING fts5(
                body, content='edition_parts', content_rowid='id', tokenize='unicode61'
            );
            CREATE TRIGGER IF NOT EXISTS index_part AFTER INSERT ON edition_parts BEGIN
                INSERT INTO archive_search(rowid, body) VALUES (new.id, new.body);
            END;
            CREATE TABLE IF NOT EXISTS edition_evidence (
                edition INTEGER NOT NULL,
                event_id TEXT NOT NULL,
                fingerprint TEXT NOT NULL,
                citations TEXT NOT NULL,
                PRIMARY KEY (edition, event_id),
                FOREIGN KEY (edition, event_id) REFERENCES edition_items(edition, event_id)
            ) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS delivery_attempts (
                id INTEGER PRIMARY KEY,
                part INTEGER NOT NULL REFERENCES edition_parts(id),
                state TEXT NOT NULL CHECK(state IN ('sending','uncertain','rejected','sent')),
                started_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                message_id INTEGER,
                CHECK ((state='sent') = (message_id IS NOT NULL))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS active_delivery ON delivery_attempts(part) WHERE state!='rejected';
            CREATE INDEX IF NOT EXISTS part_history ON delivery_attempts(part, id);
            CREATE TABLE IF NOT EXISTS source_status (
                source_id TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                location TEXT NOT NULL,
                topic_hint TEXT NOT NULL,
                checked_at TEXT NOT NULL,
                error_type TEXT,
                received INTEGER NOT NULL,
                rejected INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS editorial_holds (
                revision TEXT PRIMARY KEY REFERENCES publications(revision) ON DELETE CASCADE,
                reason TEXT NOT NULL, until_at REAL NOT NULL
            ) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS assessments (
                revision TEXT NOT NULL REFERENCES publications(revision) ON DELETE CASCADE,
                profile TEXT NOT NULL,
                model TEXT NOT NULL,
                result TEXT NOT NULL,
                PRIMARY KEY (revision, profile, model)
            ) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS provider_pauses (
                scope TEXT PRIMARY KEY, resume_at INTEGER NOT NULL, reason TEXT NOT NULL, model TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS quota_reservations (
                scope TEXT NOT NULL,
                at INTEGER NOT NULL,
                units INTEGER NOT NULL CHECK(units > 0)
            );
            CREATE INDEX IF NOT EXISTS quota_window ON quota_reservations(scope, at);
            COMMIT;
        """)
        _upgrade_event_topics(db)
        yield db


def _upgrade_event_topics(db):
    """SQLite cannot extend a CHECK in place. Preserve all pinned event references."""
    schema = db.execute("SELECT sql FROM sqlite_schema WHERE name='event_versions'").fetchone()[0]
    if "'ai'" in schema and "'github'" in schema:
        return
    db.execute('PRAGMA foreign_keys = OFF')
    with db:
        db.execute('BEGIN IMMEDIATE')
        db.execute(_EVENT_SCHEMA.replace('IF NOT EXISTS event_versions', 'expanded_events'))
        db.execute('INSERT INTO expanded_events SELECT event_id, version, headline, topic, recorded_at FROM event_versions')
        db.execute('DROP TABLE event_versions')
        db.execute('ALTER TABLE expanded_events RENAME TO event_versions')
        if db.execute('PRAGMA foreign_key_check').fetchone():
            raise sqlite3.IntegrityError('Нарушены связи событий')
    db.execute('PRAGMA foreign_keys = ON')


def record_publication(db: sqlite3.Connection, item: dict, *, observed_at: datetime) -> str:
    """Commit one observation and its source atomically. All timestamps are UTC."""
    with db:
        return _record_publication(db, item, observed_at)


def _record_publication(db, item, observed_at):
    if observed_at.utcoffset() is None:
        raise ValueError('Нужно время с часовым поясом')
    observed_at = observed_at.astimezone(timezone.utc)
    date = item.get('published_at')
    published = news_sources.parse_date(date) if isinstance(date, str) else None
    if not published or published > observed_at:
        raise ValueError('Нет достоверной даты публикации')
    source = item.get('source_id')
    if not isinstance(source, str) or not source.strip() or len(source) > 128:
        raise ValueError('Неверный источник')
    original = article_fetch.validate_url(item.get('original_url', item.get('url')))
    url = owner_discovery.canonical_url(original)
    title, summary = item.get('title'), item.get('summary', '')
    if not isinstance(title, str) or not title.strip() or not isinstance(summary, str):
        raise ValueError('Неверный текст публикации')
    title, summary = ' '.join(title.split()), ' '.join(summary.split())
    if len(title) > 300 or len(summary) > 1200:
        raise ValueError('Превышен размер материала ленты')
    payload = json.dumps([url, published.isoformat(), title, summary], ensure_ascii=False)
    revision = hashlib.sha256(payload.encode()).hexdigest()
    seen = observed_at.isoformat(timespec='microseconds')
    db.execute("""
        INSERT INTO publications
            (revision, url, original_url, published_at, title, summary, first_seen_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(revision) DO UPDATE SET
            first_seen_at = min(first_seen_at, excluded.first_seen_at),
            last_seen_at = max(last_seen_at, excluded.last_seen_at)
    """, (revision, url, original, published.isoformat(timespec='microseconds'), title, summary, seen, seen))
    db.execute("""
        INSERT INTO publication_sources (revision, source_id) VALUES (?, ?)
        ON CONFLICT(revision, source_id) DO NOTHING
    """, (revision, source))
    return revision


def read_event(db: sqlite3.Connection, event_id: str, version: int | None = None) -> dict | None:
    """Read a pinned snapshot, or the latest when no version is given."""
    row = db.execute('''
        SELECT * FROM event_versions WHERE event_id=? AND (? IS NULL OR version=?)
        ORDER BY version DESC LIMIT 1
    ''', (event_id, version, version)).fetchone()
    if row is None:
        return None
    refs = db.execute('''
        SELECT revision FROM event_publications WHERE event_id=? AND version=? ORDER BY revision
    ''', (event_id, row['version']))
    claims = {}
    for statement, revision, stance in db.execute('''
        SELECT statement, revision, stance FROM event_claims
        LEFT JOIN claim_evidence USING (event_id, version, claim_no)
        WHERE event_id=? AND version=? ORDER BY claim_no, revision
    ''', (event_id, row['version'])):
        evidence = claims.setdefault(statement, {})
        if revision is not None:
            evidence[revision] = stance
    return dict(row, revisions=[ref[0] for ref in refs], claims=claims)


def evidence_status(evidence: dict[str, str]) -> str:
    """Describe reported positions, never infer truth or independence from counts."""
    if not evidence:
        return 'unsupported'
    positions = set(evidence.values())
    if positions == {'contradicts'}:
        return 'opposed'
    if positions == {'supports', 'contradicts'}:
        return 'disputed'
    if positions != {'supports'}:
        raise ValueError('Неизвестная позиция публикации')
    return 'single_report' if len(evidence) == 1 else 'multiple_reports'


def _normalize_claims(claims):
    if not isinstance(claims, dict):
        raise ValueError('Нужен словарь утверждений')
    result = {}
    for statement, evidence in claims.items():
        if not isinstance(statement, str) or not statement.strip() or len(statement) > 2000:
            raise ValueError('Неверный текст утверждения')
        key = ' '.join(statement.split())
        if key in result or not isinstance(evidence, dict):
            raise ValueError('Повтор утверждения или неверные ссылки')
        if not all(isinstance(ref, str) and stance in ('supports', 'contradicts')
                   for ref, stance in evidence.items()):
            raise ValueError('Неверная ссылка или позиция публикации')
        result[key] = evidence
    return result


def record_event(db: sqlite3.Connection, event_id: str, *, expected_version: int,
                 headline: str, topic: str, revisions: list[str], recorded_at: datetime,
                 claims: dict[str, dict[str, str]] | None = None) -> int:
    """Append a full snapshot for an explicitly grouped event. Zero means create."""
    with db:
        db.execute('BEGIN IMMEDIATE')
        return _record_event(db, event_id, expected_version=expected_version, headline=headline, topic=topic,
                             revisions=revisions, recorded_at=recorded_at, claims=claims)


def _record_event(db: sqlite3.Connection, event_id: str, *, expected_version: int,
                 headline: str, topic: str, revisions: list[str], recorded_at: datetime,
                 claims: dict[str, dict[str, str]] | None = None) -> int:
    if not isinstance(event_id, str) or not event_id.strip() or len(event_id) > 128:
        raise ValueError('Неверный идентификатор события')
    if type(expected_version) is not int or expected_version < 0 or recorded_at.utcoffset() is None:
        raise ValueError('Неверная версия или время события')
    if not isinstance(headline, str) or not headline.strip() or len(headline) > 300:
        raise ValueError('Неверный заголовок события')
    if not isinstance(revisions, list) or not revisions or not all(isinstance(r, str) and r for r in revisions):
        raise ValueError('Нужны версии публикаций')
    claims_omitted = claims is None
    claims = _normalize_claims({} if claims is None else claims)
    refs = sorted(set(revisions))
    headline = ' '.join(headline.split())
    current = read_event(db, event_id)
    if current and current["claims"] and claims_omitted:
        raise ValueError("Передайте утверждения новой версии явно")
    if (current and current['headline'] == headline and current['topic'] == topic
            and current['revisions'] == refs and current['claims'] == claims):
        return current['version']
    if expected_version != (current['version'] if current else 0):
        raise ValueError('Версия события устарела')
    version = expected_version + 1
    db.execute('''
        INSERT INTO event_versions (event_id, version, headline, topic, recorded_at)
        VALUES (?, ?, ?, ?, ?)
    ''', (event_id, version, headline, topic, recorded_at.astimezone(timezone.utc).isoformat(timespec='microseconds')))
    db.executemany('''
        INSERT INTO event_publications (event_id, version, revision) VALUES (?, ?, ?)
    ''', [(event_id, version, ref) for ref in refs])
    for number, (statement, evidence) in enumerate(claims.items(), 1):
        db.execute('INSERT INTO event_claims (event_id, version, claim_no, statement) VALUES (?, ?, ?, ?)',
                   (event_id, version, number, statement))
        db.executemany('''
            INSERT INTO claim_evidence (event_id, version, claim_no, revision, stance) VALUES (?, ?, ?, ?, ?)
        ''', [(event_id, version, number, ref, stance) for ref, stance in evidence.items()])
    return version


def read_edition(db, owner: int, edition: int) -> list[dict] | None:
    """Return frozen message bodies and ordered (event_id, version) pairs."""
    rows = db.execute('''
        SELECT p.id, p.body, i.event_id, i.version
        FROM editions e JOIN edition_parts p ON p.edition=e.id JOIN edition_items i ON i.part=p.id
        WHERE e.owner=? AND e.id=? ORDER BY p.position, i.position
    ''', (owner, edition))
    parts = {}
    for part, body, event, version in rows:
        parts.setdefault(part, {'body': body, 'events': []})['events'].append((event, version))
    return list(parts.values()) or None


def save_edition(db, owner: int, day: date, slot: str, parts: list[dict]) -> int:
    """Freeze already composed plain-text messages. Never replace a published slot."""
    with db:
        db.execute('BEGIN IMMEDIATE')
        return _save_edition(db, owner, day, slot, parts)


def _save_edition(db, owner: int, day: date, slot: str, parts: list[dict]) -> int:
    if type(owner) is not int or owner <= 0 or type(day) is not date or slot not in ('morning', 'evening'):
        raise ValueError('Неверный ключ выпуска')
    if not parts:
        raise ValueError('Пустой выпуск')
    normalized = []
    for part in parts:
        body = part['body']
        if not isinstance(body, str) or not body.strip() or len(body.encode('utf-16-le')) > 8192:
            raise ValueError('Неверный размер сообщения')
        events = [(key, version) for key, version in part['events']]
        if not events or any(not isinstance(k, str) or type(v) is not int for k, v in events):
            raise ValueError('Нужны версии событий')
        normalized.append({'body': body, 'events': events})
    hour = 6 if slot == 'morning' else 18
    local = datetime(day.year, day.month, day.day, hour, tzinfo=ZoneInfo('Asia/Novosibirsk'))
    key = (owner, day.isoformat(), slot)
    existing = db.execute('SELECT id FROM editions WHERE owner=? AND day=? AND slot=?', key).fetchone()
    if existing:
        if read_edition(db, owner, existing[0]) != normalized:
            raise ValueError('Выпуск уже зафиксирован с другим содержимым')
        return existing[0]
    edition = db.execute('INSERT INTO editions(owner, day, slot, scheduled_at) VALUES (?,?,?,?)',
                         (*key, local.astimezone(timezone.utc).isoformat())).lastrowid
    for pos, part in enumerate(normalized):
        part_id = db.execute('INSERT INTO edition_parts(edition, position, body) VALUES (?,?,?)',
                             (edition, pos, part['body'])).lastrowid
        db.executemany('INSERT INTO edition_items(edition, part, position, event_id, version) VALUES (?,?,?,?,?)',
                       [(edition, part_id, i, k, v) for i, (k, v) in enumerate(part['events'])])
    return edition


def edition_id(db, owner, day, slot):
    row = db.execute('SELECT id FROM editions WHERE owner=? AND day=? AND slot=?',
                     (owner, day.isoformat(), slot)).fetchone()
    return row[0] if row else None


def unresolved_delivery(db, owner, event_id):
    return db.execute("""SELECT 1 FROM edition_items i JOIN editions e ON e.id=i.edition
        JOIN delivery_attempts a ON a.part=i.part WHERE e.owner=? AND i.event_id=?
        AND a.state IN ('sending','uncertain') LIMIT 1""", (owner, event_id)).fetchone() is not None


def freeze_reviewed(db, owner, day, slot, parts, evidence, recorded_at):
    """Internal composer handoff. No HTTP payloads or files; one transaction for all parts."""
    with db:
        db.execute('BEGIN IMMEDIATE')
        existing = edition_id(db, owner, day, slot)
        if existing is not None:
            return existing
        keys = [key for part in parts for key in part['events']]
        if len(keys) != len(evidence) or set(keys) != set(evidence):
            raise ValueError('Неполная привязка заметок к сообщениям')
        versions = {}
        for key in keys:
            item = evidence[key]
            prior = last_delivered(db, owner, key)
            if unresolved_delivery(db, owner, key) or prior != item['prior']:
                raise ValueError('Статус доставки изменился, пересоберите выпуск')
            claims = {text: {ref: citation[0] for ref, citation in refs.items()}
                      for text, refs in item.get('claims', {}).items()}
            versions[key] = _record_event(db, key, expected_version=item['base_version'],
                headline=item['headline'], topic=item['topic'], revisions=list(item['sources']),
                recorded_at=recorded_at, claims=claims)
        frozen = [dict(body=part['body'], events=[(key, versions[key]) for key in part['events']])
                  for part in parts]
        issue = _save_edition(db, owner, day, slot, frozen)
        db.executemany('INSERT INTO edition_evidence VALUES (?,?,?,?)', [
            (issue, key, item['fingerprint'], json.dumps(item.get('claims', {}), ensure_ascii=False))
            for key, item in evidence.items()])
        return issue


def read_citations(db, owner, edition, event_id):
    """Quotes belong to the exact issue, even when several issues share one event version."""
    row = db.execute('SELECT citations FROM edition_evidence c JOIN editions e ON e.id=c.edition '
                     'WHERE e.owner=? AND e.id=? AND c.event_id=?', (owner, edition, event_id)).fetchone()
    return json.loads(row[0]) if row else None


def archive(db, owner: int, query: str = '', *, before: str | None = None, limit: int = 20) -> list[dict]:
    """Newest first. Use the last scheduled_at as the next page cursor."""
    if not 1 <= limit <= 100 or len(query) > 200:
        raise ValueError('Неверные параметры поиска')
    sql = 'SELECT * FROM editions WHERE owner=?'
    args = [owner]
    if before:
        sql += ' AND scheduled_at < ?'
        args.append(before)
    if query.strip():
        sql += ''' AND id IN (SELECT p.edition FROM archive_search f
                  JOIN edition_parts p ON p.id=f.rowid WHERE archive_search MATCH ?)'''
        args.append('"' + query.replace('"', '""') + '"')
    return [dict(r) for r in db.execute(sql + ' ORDER BY scheduled_at DESC LIMIT ?', (*args, limit))]


def history_context(db, owner, topic, subject, before, event):
    """One scoped FTS query. Only sent event headlines, never the whole matching part."""
    if len(subject) < 4 or len(subject) > 60:
        return []
    match = '"' + subject.replace('"', '""') + '"'
    rows = db.execute("""SELECT e.day, v.headline FROM archive_search f
        JOIN edition_parts p ON p.id=f.rowid JOIN editions e ON e.id=p.edition
        JOIN delivery_attempts a ON a.part=p.id AND a.state='sent'
        JOIN edition_items i ON i.part=p.id JOIN event_versions v USING(event_id,version)
        WHERE archive_search MATCH ? AND e.owner=? AND v.topic=? AND v.event_id<>?
        AND e.scheduled_at < ? ORDER BY e.scheduled_at DESC LIMIT 30""",
        (match, owner, topic, event, before.astimezone(timezone.utc).isoformat()))
    return [dict(row) for row in rows if subject.casefold() in row['headline'].casefold()][:2]


def claim_part(db, owner: int, edition: int) -> dict | None:
    """Claim strictly in order. A crash leaves sending blocked for reconciliation."""
    with db:
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('''
            SELECT p.id, p.body, a.state FROM edition_parts p JOIN editions e ON p.edition=e.id
            LEFT JOIN delivery_attempts a ON a.part=p.id AND a.state!='rejected'
            WHERE e.owner=? AND e.id=? AND (a.state IS NULL OR a.state!='sent')
            ORDER BY p.position LIMIT 1
        ''', (owner, edition)).fetchone()
        if not row or row['state']:
            return None
        # A later issue may have picked up undelivered stories while this one was interrupted.
        # Never resume an obsolete part or split its frozen body during delivery.
        if db.execute("""SELECT 1 FROM edition_items old JOIN editions earlier ON earlier.id=old.edition
                JOIN edition_items new ON new.event_id=old.event_id JOIN editions later ON later.id=new.edition
                WHERE old.part=? AND later.owner=earlier.owner AND later.scheduled_at>earlier.scheduled_at
                LIMIT 1""", (row['id'],)).fetchone():
            return None
        now = datetime.now(timezone.utc).isoformat()
        attempt = db.execute('''INSERT INTO delivery_attempts(part, state, started_at, updated_at)
                                VALUES (?, 'sending', ?, ?)''', (row['id'], now, now)).lastrowid
        return {'attempt': attempt, 'body': row['body']}


def finish_part(db, owner: int, attempt: int, state: str, message_id: int | None = None):
    """Use rejected only for confirmed non-delivery, never for a timeout."""
    if state not in ('sent', 'rejected', 'uncertain') or (state == 'sent') != (message_id is not None):
        raise ValueError('Неверный результат доставки')
    if message_id is not None and (type(message_id) is not int or message_id <= 0):
        raise ValueError('Неверный номер сообщения')
    with db:
        result = db.execute('''
            UPDATE delivery_attempts SET state=?, message_id=?, updated_at=?
            WHERE id=? AND state IN ('sending','uncertain') AND part IN
            (SELECT p.id FROM edition_parts p JOIN editions e ON p.edition=e.id WHERE e.owner=?)
        ''', (state, message_id, datetime.now(timezone.utc).isoformat(), attempt, owner))
        if not result.rowcount:
            raise ValueError('Недоступная или завершённая попытка')


def delivery_history(db, owner: int, edition: int) -> list[dict]:
    return [dict(r) for r in db.execute('''
        SELECT p.position, a.* FROM delivery_attempts a JOIN edition_parts p ON p.id=a.part
        JOIN editions e ON p.edition=e.id WHERE e.owner=? AND e.id=? ORDER BY a.id
    ''', (owner, edition))]


def last_delivered(db, owner: int, event_id: str) -> dict | None:
    """Compare against the message actually sent, even in a partial edition."""
    row = db.execute('''
        SELECT i.version, e.scheduled_at, a.message_id FROM edition_items i
        JOIN editions e ON e.id=i.edition JOIN delivery_attempts a ON a.part=i.part
        WHERE i.event_id=? AND e.owner=? AND a.state='sent'
        ORDER BY e.scheduled_at DESC LIMIT 1
    ''', (event_id, owner)).fetchone()
    return dict(row) if row else None


def storage_bytes(db) -> dict:
    page = db.execute('PRAGMA page_size').fetchone()[0]
    return {key: page * db.execute(sql).fetchone()[0] for key, sql in
            [('allocated', 'PRAGMA page_count'), ('reusable', 'PRAGMA freelist_count')]}


def prune_unlinked(db, *, before: datetime, limit: int = 500, dry_run: bool = True) -> int:
    """Only unreferenced feed revisions. No implicit retention period or VACUUM."""
    if before.utcoffset() is None or not 1 <= limit <= 500:
        raise ValueError('Неверные параметры очистки')
    with db:
        db.execute('BEGIN IMMEDIATE')
        rows = db.execute('''SELECT revision FROM publications p WHERE last_seen_at < ?
            AND NOT EXISTS (SELECT 1 FROM event_publications i WHERE i.revision=p.revision)
            ORDER BY last_seen_at, revision LIMIT ?''',
            (before.astimezone(timezone.utc).isoformat(timespec='microseconds'), limit)).fetchall()
        if not dry_run:
            db.executemany('DELETE FROM publications WHERE revision=?', rows)
        return len(rows)


def backup(db, destination):
    """Write a checked snapshot to a new file only. Never overwrite a working DB."""
    if db.in_transaction:
        raise ValueError('Сначала завершите транзакцию')
    path = Path(destination)
    path.touch(mode=0o600, exist_ok=False)
    try:
        with closing(sqlite3.connect(path)) as target:
            db.backup(target)
            if target.execute('PRAGMA integrity_check').fetchall() != [('ok',)] or target.execute(
                    'PRAGMA foreign_key_check').fetchone():
                raise ValueError('Повреждённая копия')
            target.execute("INSERT INTO archive_search(archive_search, rank) VALUES('integrity-check', 1)")
            target.commit()
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def restore(snapshot, destination):
    """Restore offline into a separate file, not on top of an open database."""
    with closing(sqlite3.connect(Path(snapshot).resolve().as_uri() + '?mode=ro', uri=True)) as source:
        backup(source, destination)


def save_collection(path, sources, items, errors, now, *, max_bytes=None):
    """One short transaction per fetched batch, on a worker-owned connection."""
    checked_at = now.astimezone(timezone.utc).isoformat(timespec='microseconds')
    stats = {s['id']: dict(error_type=errors.get(s['id']), received=0, rejected=0) for s in sources}
    revisions = set()
    with open_store(path, max_bytes=max_bytes) as db, db:
        db.execute('BEGIN IMMEDIATE')
        for item in items:
            counts = stats[item['source_id']]
            counts['received'] += 1
            try:
                revisions.add(_record_publication(db, item, now))
            except (ValueError, article_fetch.ArticleError):
                counts['rejected'] += 1
        for source in sources:
            key = source['id']
            counts = stats[key]
            db.execute('''
                INSERT INTO source_status(source_id, name, location, topic_hint, checked_at, error_type, received, rejected)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(source_id) DO UPDATE SET name=excluded.name, location=excluded.location,
                    topic_hint=excluded.topic_hint, checked_at=excluded.checked_at, error_type=excluded.error_type,
                    received=excluded.received, rejected=excluded.rejected
                WHERE excluded.checked_at >= source_status.checked_at
            ''', (key, source['name'], source['location'], source['topic_hint'], checked_at,
                  counts['error_type'], counts['received'], counts['rejected']))
    return {'sources': stats, 'unique_revisions': len(revisions)}


# Explicit opt-in from the bounded trial, never inferred from missing configuration.
PROVIDER_LIMITS = object()


def reserve_usage(db, scope: str, *, units: int, limits, now=None) -> bool:
    """Charge one physical attempt before I/O; windows map seconds to (calls, units).

    A scope identifies a shared provider quota, not an individual key. No refunds
    on ambiguous failures. This ledger only sees editorial calls using this file.
    """
    if not limits:
        return False
    if not isinstance(scope, str) or not scope.strip() or type(units) is not int or units <= 0:
        raise ValueError('Неверный счётчик расхода')
    now = now or datetime.now(timezone.utc)
    if now.utcoffset() is None:
        raise ValueError('Нужно время с часовым поясом')
    second = int(now.timestamp())
    # Explicit local limits still apply across the entire provider family.
    models = ('editorial:openrouter', 'editorial:groq', 'editorial:gemini')
    searches = ('editorial:tavily', 'editorial:keyless-search')
    if limits is PROVIDER_LIMITS:
        if scope not in models + searches:
            return False
        limits = {}  # Still record every physical attempt below.
    family = models if scope in models else searches if scope in searches else (scope,)
    marks = ','.join('?' for _ in family)
    retention = 31 * 86400
    with db:
        db.execute('BEGIN IMMEDIATE')
        for window, (calls, ceiling) in limits.items():
            if (type(window) is not int or not 0 < window <= retention or
                    any(type(n) is not int or n < 0 for n in (calls, ceiling))):
                raise ValueError('Неверное окно или предел расхода')
            # Include the boundary second conservatively and count future rows on clock rollback.
            used, total = db.execute(f'SELECT count(*), coalesce(sum(units), 0) FROM quota_reservations '
                                     f'WHERE scope IN ({marks}) AND at>=?', (*family, second-window)).fetchone()
            if used >= calls or total + units > ceiling:
                return False
        db.execute('DELETE FROM quota_reservations WHERE scope=? AND at<?', (scope, second-retention))
        db.execute('INSERT INTO quota_reservations(scope, at, units) VALUES (?,?,?)', (scope, second, units))
    return True
