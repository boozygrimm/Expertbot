"""One opt-in studio rehearsal; no installation, automatic scheduling or public delivery."""
import argparse
import json
import os
from pathlib import Path
import re
import sqlite3
import time


def main():
    import requests
    from expertlab.warehouse import check, storage_id
    from news_prototype import editorial_env, editorial_publish as pub
    from news_prototype.paper_bridge import stage

    parser = argparse.ArgumentParser()
    parser.add_argument('--minimum', type=int, choices=range(11))
    parser.add_argument('--event')
    parser.add_argument('--version', type=int, default=1)
    parser.add_argument('--withdraw', action='store_true')
    args = parser.parse_args()
    if (args.version!=1 or args.withdraw) and not args.event:
        parser.error('Specify one event')
    root = Path('/data/expertbot-news-trial')
    state = root/'state'
    key = os.getenv('PAPER_SHADOW_KEY')
    if not key:
        from expertlab.shadow_check import read_key
        key = read_key(root)
    url = os.getenv('PAPER_SHADOW_URL') or 'https://expertbot-mgiw.onrender.com/paper-shadow'
    if len(key)<32 or not re.fullmatch(r'https://[a-zA-Z0-9.-]+/paper-shadow', url):
        raise ValueError('configuration')
    os.umask(0o077)
    with requests.Session() as session:
        session.trust_env = False

        def notify(data):
            response = session.post(url, json=data, headers={'Authorization':'Bearer '+key},
                                    allow_redirects=False, timeout=15)
            if response.status_code!=200 or response.json()!=dict(event=data['event'], version=data['version']):
                raise ValueError('receipt')

        if args.withdraw:
            notify(dict(event=args.event, version=args.version))
            print('withdrawn')
            return
        env = editorial_env.read(root)
        call = pub.telegram(session, env['TELEGRAM_TOKEN'])
        channel = storage_id()

        def upload(item):
            _, rich, files = pub.prepare(item)
            if check(call, channel, int(env['NEWS_OWNER_ID'])):
                raise ValueError('storage')
            return call('sendRichMessage', dict(chat_id=channel, rich_message=rich,
                                                disable_notification='true'), files)

        # Atomic queue snapshots only; never hold the live editor's lock across network I/O.
        with sqlite3.connect(root/'paper-shadow.db') as db:
            queue = json.loads((state/'hourly.json').read_text())
            for slot in [s for s in queue['slots'] if not s.get('state')][:3]:
                if args.event and slot['item']['event']!=args.event:
                    continue
                current = json.loads((state/'hourly.json').read_text())
                if ((state/'PAUSE').exists() or not current.get('automatic') or slot not in current['slots']
                        or json.loads((state/'automatic.json').read_text()).get('channel')!=pub.CHANNEL):
                    return
                print(stage(db, slot, args.version, channel, upload, notify,
                            now=int(time.time()), minimum=args.minimum))


if __name__=='__main__':
    try:
        main()
    except Exception as exc:
        raise SystemExit('Mirror stopped: '+type(exc).__name__) from None
