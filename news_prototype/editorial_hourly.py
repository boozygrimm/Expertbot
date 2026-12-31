"""One explicitly approved edition. Invoked under trial.sh's cross-process flock."""
from datetime import datetime, timedelta
import json
from zoneinfo import ZoneInfo

from news_prototype.editorial_channel import settings, interval, paced
from news_prototype.editorial_worker import write_json

ZONE = ZoneInfo('Asia/Novosibirsk')


def build(root, plan, now, prepare):
    if plan.get('dry_run') is not True or plan['day'] != now.date().isoformat():
        raise ValueError('Нужен текущий выпуск')
    cfg = settings(root)
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    at = max(midnight + timedelta(minutes=cfg['start']),
             now.replace(second=0, microsecond=0) + timedelta(minutes=1))
    stop = midnight + timedelta(minutes=cfg['evening'])
    settings_cfg = cfg
    cfg = paced(cfg, at.hour * 60 + at.minute, sum('index' not in i and not i['draft'] for i in plan['items']))
    events = set()
    slots = []
    for item in plan['items']:
        if 'index' in item:
            continue
        event = item['event']
        if not isinstance(event, str) or not event or event in events:
            raise ValueError('Повтор события')
        events.add(event)
        title, _, _ = prepare(item)
        reserve = item['draft'] or at >= stop
        print('Резерв' if reserve else at.strftime('%H:%M'), json.dumps(title, ensure_ascii=False))
        if not reserve:
            delay = max(30, interval(cfg, plan['day'], event))
            minimum = max(30, interval(settings_cfg, plan['day'], event))
            slots.append(dict(due=int(at.timestamp()), item=item, delay=minimum * 60))
            at += timedelta(minutes=delay)
    return dict(day=plan['day'], slots=slots, stop=int(stop.timestamp()), interval=cfg['spacing']*60)


def manage(root, action, prepare):
    path = root / 'hourly.json'
    if action == 'cancel':
        path.unlink(missing_ok=True)
        print('Почасовая очередь отменена.')
        return
    if action == 'queue':
        if not path.exists():
            print('Почасовая очередь выключена.')
            return
        data = json.loads(path.read_text())
        print('Подтверждённый выпуск', data['day'], 'НСК')
        for slot in data['slots']:
            print(datetime.fromtimestamp(slot['due'], ZONE).strftime('%H:%M'), slot.get('state', 'ожидает'),
                  json.dumps(prepare(slot['item'])[0], ensure_ascii=False))
        return
    if path.exists():
        raise SystemExit('Сначала проверьте ./news queue и отмените старый выпуск через ./news cancel')
    data = build(root, json.loads((root / 'channel-plan.json').read_text()), datetime.now(ZONE), prepare)
    if not data['slots'] or action == 'plan':
        print('Без отправки. В расписании:', len(data['slots']))
        return
    if action == 'schedule' and input('Разрешить публикацию по часам НСК? Введите @alcocoola: ').strip() == '@alcocoola':
        write_json(path, data)
        print('Очередь сохранена. Для отправки нужен регулярный запуск ./news tick.')


def due(root, now):
    path = root / 'hourly.json'
    if not path.exists() or (root / 'PAUSE').exists():
        return None
    data = json.loads(path.read_text())
    if data.get('automatic'):
        permit = root / 'automatic.json'
        if not permit.exists() or json.loads(permit.read_text()).get('channel') != '@alcocoola':
            return None
        cfg = settings(root)
        local = datetime.fromtimestamp(now, ZONE)
        if not cfg['start'] <= local.hour*60 + local.minute < cfg['evening']:
            return None
    if now >= data['stop'] or now < data.get('next', 0):
        return None
    for slot in data['slots']:
        if slot.get('state') == 'started':
            raise SystemExit('Сверьте канал: незавершённая отправка. Очередь остановлена.')
        if not slot.get('state'):
            return (data, slot) if now >= slot['due'] else None
    return None


def dispatch(root, data, slot, send, clock):
    path = root / 'hourly.json'
    if clock() >= data['stop'] or (root / 'PAUSE').exists():
        return
    slot['state'] = 'started'
    write_json(path, data)
    sent = send(dict(day=data['day'], dry_run=True, items=[slot['item']]))
    slot['state'] = 'sent' if sent else 'skipped'
    if sent:
        data['next'] = clock() + slot.get('delay', data['interval'])
    write_json(path, data)
