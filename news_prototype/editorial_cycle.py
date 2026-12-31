"""Opt-in rolling queue. Caller holds bootstrap.lock; no Telegram calls here."""
from datetime import datetime, timedelta
import json
import os
from pathlib import Path
import sys

from news_prototype import editorial_channel as channel, editorial_env, editorial_hourly as hourly
from news_prototype import editorial_worker as worker
from news_prototype.editorial_publish import CHANNEL, prepare


def load(path):
    return json.loads(path.read_text()) if path.exists() else {}


def credentials(root):
    env = editorial_env.read(root.parent)
    if not env.get('GEMINI_KEYS'):
        raise ValueError('Нужен Gemini')
    if all(env.get(k) for k in editorial_env.CF):
        os.environ['NEWS_ART_ROOT'] = str(root.resolve())
    return {p: worker._parse_keys(k, env[k]) for p,k in
            [('gemini','GEMINI_KEYS'), ('tavily','TAVILY_API_KEY')] if env.get(k)}


def refill(root, now, collect, clock):
    permit, queue = root/'automatic.json', root/'hourly.json'
    policy = load(permit)
    if policy.get('channel') != CHANNEL or (root/'PAUSE').exists():
        return
    cfg = channel.settings(root)
    minute = now.hour*60 + now.minute
    if not cfg['start'] <= minute < cfg['evening'] or now.timestamp() < policy.get('retry', 0):
        return
    data = load(queue)
    if data and not data.get('automatic'):
        return
    if any(s.get('state') == 'started' for s in data.get('slots', [])):
        raise SystemExit('Проверьте незавершённую отправку')
    day = now.date().isoformat()
    if data.get('day') != day:
        data = dict(automatic=True, day=day, slots=[], interval=cfg['spacing']*60, next=data.get('next',0))
    slots = data['slots']
    waiting = [s for s in slots if not s.get('state')]
    if len(waiting) >= 3 or any(s['due'] <= now.timestamp() for s in waiting):
        return
    # Never ask the writer for more stories than fit before closing.
    first = max(int(now.timestamp()) + 60, data.get('next', 0))
    if waiting:
        first = max(first, waiting[-1]['due'] + waiting[-1]['delay'])
    close = now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(minutes=cfg['evening'])
    if first >= close.timestamp():
        return
    capacity = 1 + (int(close.timestamp()) - first - 1) // (60 * cfg['spacing'])
    limit = min(3 - len(waiting), capacity)
    policy.update(retry=int(now.timestamp())+3600, result='running')
    worker.write_json(permit, policy)
    report = collect(root, limit)
    policy['result'] = report['result']
    worker.write_json(permit, policy)
    if report['result'] != 'preview' or not report.get('preview', {}).get('channel', {}).get('posts'):
        return
    plan = load(root/'channel-plan.json')
    now = clock()
    if (plan.get('dry_run') is not True or plan.get('day') != day or now.date().isoformat() != day
            or (root/'PAUSE').exists() or load(permit) != policy):
        return
    stop = now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(minutes=cfg['evening'])
    data['stop'] = int(stop.timestamp())
    due = max(int(now.timestamp())+60, data.get('next', 0))
    if waiting:
        due = max(due, waiting[-1]['due'] + waiting[-1]['delay'])
    seen = {s['item']['event'] for s in slots} | worker.channel_memory(root)[0]
    initial = len(slots)
    for item in plan['items']:
        if len(slots)-initial >= limit or due >= data['stop']:
            break
        if 'index' in item or item['draft'] or item['event'] in seen:
            continue
        prepare(item)
        seen.add(item['event'])
        delay = max(30, channel.interval(cfg, day, item['event'])) * 60
        slots.append(dict(item=item, due=due, delay=delay))
        due += delay
    worker.write_json(queue, data)


def queue_summary(root):
    data = load(root/'hourly.json')
    slots = data.get('slots', [])
    automatic = load(root/'automatic.json').get('channel') == CHANNEL
    lines = ['Газета · очередь НСК ' + data.get('day', ''),
             'Автовыпуск разрешён' if automatic else 'Автовыпуск выключен']
    if (root/'PAUSE').exists():
        lines.append('⏸ На паузе')
    if any(s.get('state') == 'started' for s in slots):
        lines.append('⚠️ Незавершённая отправка. Сверьте канал.')
    waiting = [s for s in slots if not s.get('state')]
    lines.append(f"Отправлено: {sum(s.get('state') == 'sent' for s in slots)} · Ожидают: {len(waiting)}")
    for slot in waiting[:12]:
        title = slot['item']['rich_message']['blocks'][0]['text']
        at = datetime.fromtimestamp(slot['due'], hourly.ZONE)
        lines.append(f'{at:%H:%M} · {title[:100]}')
    return dict(text='\n'.join(lines))


def main(root, action):
    permit, queue = root/'automatic.json', root/'hourly.json'
    if action == 'auto-off':
        permit.unlink(missing_ok=True)
        if load(queue).get('automatic'):
            queue.unlink()
        print('Автоматический выпуск выключен.')
    elif action == 'auto-on':
        if queue.exists() or permit.exists() or not (root/'trial.json').exists():
            raise SystemExit('Сначала проверьте выпуск и очередь.')
        credentials(root)
        if not editorial_env.read(root.parent).get('TELEGRAM_TOKEN'):
            raise SystemExit('Нужен TELEGRAM_TOKEN')
        if input('Разрешить ежедневную автоматическую публикацию без просмотра? Введите @alcocoola: ').strip() == CHANNEL:
            worker.write_json(permit, dict(channel=CHANNEL))
            print('Разрешено. Для работы нужен таймер.')
    elif action == 'refill':
        def clock():
            return datetime.now(hourly.ZONE)
        if os.getloadavg()[0] < 2:
            refill(root, clock(), lambda r, limit: worker.trial(r, confirmed=credentials(r), ready_limit=limit), clock)
    else:
        policy = load(permit)
        print('Автовыпуск:', 'разрешён' if policy.get('channel') == CHANNEL else 'выключен',
              '·', policy.get('result', '—'), '· PAUSE' if (root/'PAUSE').exists() else '')


if __name__ == '__main__':
    main(Path(sys.argv[1]), sys.argv[2])
