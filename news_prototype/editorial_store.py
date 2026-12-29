"""Publication revisions for the newspaper. No legacy reads, AI or delivery.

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
