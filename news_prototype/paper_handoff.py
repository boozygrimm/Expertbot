"""Studio side of a single batch transfer, under trial.sh's bootstrap.lock.

The public publisher already excludes every posts row except rejected. Reserve
all events in one transaction before Render can receive any authority. Never
release a reservation merely because an HTTP acknowledgement was lost.
"""
import json


def reserve(state, db, archive, receipts, now, prepare):
    from news_prototype.paper_bridge import stage
    queue = json.loads((state/'hourly.json').read_text())
    permit = json.loads((state/'automatic.json').read_text())
    if (not queue.get('automatic') or permit.get('channel')!='@alcocoola'
            or (state/'PAUSE').exists() or any(s.get('state')=='started' for s in queue['slots'])):
        raise ValueError('not idle')
    pending = [s for s in queue['slots'] if not s.get('state')]
    waiting = {s['item']['event']:s for s in pending}
    if len(waiting)!=len(pending):
        raise ValueError('duplicate event')
    if not 1<=len(waiting)<=3 or len(receipts)!=len(waiting):
        raise ValueError('batch size')
    rows = []
    with db:
        db.execute('BEGIN IMMEDIATE')
        if db.execute("SELECT 1 FROM posts WHERE status='unknown'").fetchone():
            raise ValueError('outstanding delivery')
        db.execute('CREATE TABLE IF NOT EXISTS handoffs(event TEXT PRIMARY KEY, version INTEGER, source INTEGER, stored INTEGER)')
        for receipt in receipts:
            event = receipt['event']
            slot = waiting.pop(event)
            item = slot['item']
            due = slot['due']
            if (item['draft'] or 'index' in item or receipt['expires']<=now
                    or due>=queue['stop'] or receipt['due']!=due or receipt['expires']!=due+slot['delay']
                    or receipt['channel']>=0 or receipt['message']<=0 or receipt['version']<1):
                raise ValueError('stale slot')
            # Verify the exact archived text, photo, schedule and Telegram ID, without uploading.
            verified = []
            stage(archive, slot, receipt['version'], receipt['channel'], None, verified.append, now=now)
            if verified!=[receipt]:
                raise ValueError('archive mismatch')
            row = (event,receipt['version'],receipt['channel'],receipt['message'])
            prior = db.execute('SELECT status FROM posts WHERE event=?',(event,)).fetchone()
            if prior:
                if prior!=('delegated',) or db.execute('SELECT * FROM handoffs WHERE event=?',(event,)).fetchone()!=row:
                    raise ValueError('delivery conflict')
                rows.append((*row,due,receipt['expires']))
                continue
            title, _, _ = prepare(item)
            db.execute("INSERT INTO posts VALUES (?, 'delegated', NULL)", (event,))
            db.execute('INSERT INTO headlines VALUES (?,?,?,?)',(event,queue['day'],item['topic'],title))
            db.execute('INSERT INTO handoffs VALUES (?,?,?,?)',row)
            rows.append((*row,due,receipt['expires']))
    return sorted(rows)


def reconcile(db, item):
    """Only a matching positive Telegram receipt can complete a reservation."""
    if item.get('state') == 'withdrawn':
        # Not a Telegram rejection: this event must remain blocked in channel_memory.
        with db:
            return bool(db.execute("""UPDATE posts SET status='withdrawn'
                WHERE event=? AND status='delegated' AND event IN (
                SELECT event FROM handoffs WHERE version=? AND source=? AND stored=?)""",
                (item['event'], item['version'], item['channel'], item['message'])).rowcount)
    message = item.get('receipt')
    if item.get('state')!='sent' or type(message)!=int or message<=0:
        return False
    with db:
        return bool(db.execute('''UPDATE posts SET status='sent',message=?
            WHERE event=? AND status='delegated' AND event IN (
            SELECT event FROM handoffs WHERE version=? AND source=? AND stored=?)''',
            (message,item['event'],item['version'],item['channel'],item['message'])).rowcount)
