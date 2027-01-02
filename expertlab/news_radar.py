"""Offline rehearsal: extract a bounded signal at review, reconcile only sent posts.

No Telegram client, provider credentials, scheduler or write access to cards required.
"""
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
from expertlab.radar_rules import PROMPT, TOPICS, extract

from expertlab import cards


def match(topic, current):
    terms = TOPICS[topic][1]
    return sorted(n for n, event in current.items() if event['card']['status'] not in cards.CLOSED
                  and any(term in (event['card']['title']+' '+event['card']['accept']).casefold() for term in terms))


def interest(signal, targets, current):
    # Relevance to the workshop, NOT credibility or owner-assigned priority.
    if signal['kind'] == 'risk':
        return 'risk'
    if any(current[n]['card']['author'] == 'owner' and current[n]['card']['status'] != 'deferred'
           for n in targets):
        return 'direct'
    return 'watch'


class Trial:
    prompt = PROMPT

    def __init__(self, path):
        self.path = Path(path)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS signals (fingerprint TEXT PRIMARY KEY, data TEXT NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS pending (event TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, headline TEXT NOT NULL)')
            db.execute('''CREATE TABLE IF NOT EXISTS findings (
                number INTEGER PRIMARY KEY, identity TEXT UNIQUE, data TEXT NOT NULL, message INTEGER NOT NULL)''')

    def preview(self, db, owner, **options):
        from news_prototype import editorial_preview
        result = editorial_preview.preview(db, owner, radar=self, **options)
        try:
            self.stage(result)
        except sqlite3.Error:
            result['stats']['radar_stage_error'] = 1
        return result

    def capture(self, fingerprint, value, documents):
        signal = extract(value, documents)
        if signal:
            with closing(sqlite3.connect(self.path)) as db, db:
                db.execute('INSERT OR IGNORE INTO signals VALUES (?,?)', (fingerprint, cards.encode(signal)))

    def stage(self, preview):
        # Only assembled posts. Replace a superseded draft, including a new one without a signal.
        with closing(sqlite3.connect(self.path)) as db, db:
            for post in preview['posts']:
                event = post['event']
                fingerprint = preview['evidence'][event]['fingerprint']
                db.execute('INSERT OR REPLACE INTO pending VALUES (?,?,?)', (event, fingerprint, post['headline']))

    def reconcile(self, receipts, snapshot):
        current = cards.replay(cards.unpack(snapshot))
        uri = Path(receipts).resolve().as_uri() + '?mode=ro'
        with closing(sqlite3.connect(uri, uri=True)) as delivery, closing(sqlite3.connect(self.path)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            pending = db.execute('SELECT event,headline,data FROM pending JOIN signals USING(fingerprint)')
            for event, headline, raw in pending.fetchall():
                row = delivery.execute("""SELECT message FROM posts JOIN headlines USING(event)
                    WHERE event=? AND headline=? AND status='sent'""", (event, headline)).fetchone()
                if not row or type(row[0]) is not int or row[0] <= 0:
                    continue
                signal = json.loads(raw)
                targets = match(signal['topic'], current)
                if not targets:
                    continue
                # Same source and fact is one observation, not a second wish.
                key = [signal['source'], ' '.join(signal['fact'].casefold().split())]
                identity = hashlib.sha256(cards.encode(key).encode()).hexdigest()
                finding = dict(signal, targets=targets, headline=headline, interest=interest(signal, targets, current))
                db.execute('INSERT OR IGNORE INTO findings(identity,data,message) VALUES (?,?,?)',
                           (identity, cards.encode(finding), row[0]))
                db.execute('DELETE FROM pending WHERE event=?', (event,))

    def findings(self):
        return read_findings(self.path)


def read_findings(path):
    with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True)) as db:
        return [dict(json.loads(raw), number=f'Р-{n:04d}', message=message, status='unverified')
                for n, raw, message in db.execute('SELECT number,data,message FROM findings ORDER BY number')]


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('journal', type=Path)
    parser.add_argument('--receipts', type=Path)
    parser.add_argument('--snapshot', type=Path)
    args = parser.parse_args()
    if bool(args.receipts) != bool(args.snapshot):
        parser.error('provide both --receipts and --snapshot, or neither for read-only listing')
    if args.receipts:
        if args.journal.resolve() in (args.receipts.resolve(), args.snapshot.resolve()):
            parser.error('use a separate journal')
        Trial(args.journal).reconcile(args.receipts, json.loads(args.snapshot.read_text()))
    print(cards.encode(read_findings(args.journal)))
