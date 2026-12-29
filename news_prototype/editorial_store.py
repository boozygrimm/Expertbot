"""Publication and event revisions for the newspaper. No legacy reads, AI or delivery.

A canonical URL identifies a publication, not an event. Multiple feeds can
report the same revision. Content referenced by revision ID never changes;
only the set of reporting sources and observation times can grow.
"""
from datetime import datetime, timezone
import hashlib
import json
import sqlite3
from contextlib import closing, contextmanager

from news_prototype import article_fetch, news_sources, owner_discovery


@contextmanager
def open_store(path):
    """Open a local database for one synchronous worker, never across threads."""
    with closing(sqlite3.connect(path, isolation_level='IMMEDIATE')) as db:
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys = ON')
        db.executescript("""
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
            CREATE TABLE IF NOT EXISTS publication_sources (
                revision TEXT NOT NULL REFERENCES publications(revision) ON DELETE CASCADE,
                source_id TEXT NOT NULL,
                PRIMARY KEY (revision, source_id)
            ) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS event_versions (
                event_id TEXT NOT NULL,
                version INTEGER NOT NULL CHECK(version > 0),
                headline TEXT NOT NULL,
                topic TEXT NOT NULL CHECK(topic IN ('science', 'technology', 'games', 'humor')),
                recorded_at TEXT NOT NULL,
                PRIMARY KEY (event_id, version)
            ) WITHOUT ROWID;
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
            COMMIT;
        """)
        yield db


def record_publication(db: sqlite3.Connection, item: dict, *, observed_at: datetime) -> str:
    """Commit one observation and its source atomically. All timestamps are UTC."""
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
    with db:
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
    with db:
        # Serialize read/compare/append even when two workers open the same file.
        db.execute('BEGIN IMMEDIATE')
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
