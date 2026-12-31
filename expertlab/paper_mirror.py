"""One opt-in studio rehearsal; no installation, automatic scheduling or public delivery."""
import argparse
import json
import os
from pathlib import Path
import sqlite3
import time


def main():
    from expertlab.shadow_check import studio_key, URL
    from expertlab.warehouse import check, storage_id
    from news_prototype.paper_bridge import stage

    run(check, storage_id, stage, studio_key, URL)


def run(check, storage_id, stage, studio_key, URL):
    import requests
    from news_prototype import editorial_env, editorial_publish as pub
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
    key = studio_key(root.parent/'video-prototype/.env')
    url = URL
    os.umask(0o077)
    with requests.Session() as session:
        session.trust_env = False

        channel = storage_id()
        probe = session.post(url, json={'probe':channel}, headers={'Authorization':'Bearer '+key},
                             allow_redirects=False, timeout=15)
        if probe.status_code!=200 or probe.json()!=dict(trial=True, channel=channel):
            print(json.dumps(dict(error='probe_'+str(probe.status_code))))
            raise ValueError('trial disabled or storage mismatch')

        def notify(data):
            response = session.post(url, json=data, headers={'Authorization':'Bearer '+key},
                                    allow_redirects=False, timeout=15)
            if response.status_code!=200 or response.json()!=dict(event=data['event'], version=data['version']):
                print(json.dumps(dict(error='receipt_'+str(response.status_code))))
                raise ValueError('receipt')
            if 'message' in data:
                print(json.dumps(dict(message=data['message'], due=data['due'], version=data['version'])))

        if args.withdraw:
            notify(dict(event=args.event, version=args.version))
            print('withdrawn')
            return
        env = editorial_env.read(root)
        call = pub.telegram(session, env['TELEGRAM_TOKEN'])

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
