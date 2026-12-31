"""Manual, single-channel release of a local rehearsal. Never collect or call models."""
import base64
import getpass
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import time
import warnings

import requests

from news_prototype.editorial_layout import styled, fit_photo, plain_dashes
from news_prototype.article_fetch import validate_url
from news_prototype.editorial_preview import SECTIONS
from news_prototype.news_image_codec import MAX_JPEG_BYTES

CHANNEL = '@alcocoola'


class Rejected(Exception):
    """Telegram explicitly refused a request. No raw provider text in logs."""


def telegram(session, token):
    def call(method, data, files=None):
        response = session.post(f'https://api.telegram.org/bot{token}/{method}', data=data,
                                files=files, timeout=(10, 60), allow_redirects=False)
        body = response.json()
        code = response.status_code
        if 400 <= code < 500 and body.get('ok') is False and body.get('error_code') == code:
            raise Rejected(code)
        if code != 200 or body.get('ok') is not True:
            raise RuntimeError('Неизвестный результат')
        return body['result']
    return call


def bind(db, call):
    bot = call('getMe', {})
    chat = call('getChat', {'chat_id': CHANNEL})
    cid = chat['id']
    if (chat['type'] != 'channel' or '@' + chat['username'].lower() != CHANNEL
            or type(cid) is not int or cid >= 0):
        raise ValueError('Канал не совпадает')
    member = call('getChatMember', dict(chat_id=cid, user_id=bot['id']))
    if member['status'] != 'administrator' or member.get('can_post_messages') is not True:
        raise PermissionError('Боту нужно право публикации')
    db.execute('CREATE TABLE IF NOT EXISTS destination (singleton INTEGER PRIMARY KEY, chat INTEGER)')
    db.execute('CREATE TABLE IF NOT EXISTS posts (event TEXT PRIMARY KEY, status TEXT, message INTEGER)')
    with db:
        db.execute('INSERT OR IGNORE INTO destination VALUES (1,?)', (cid,))
    if db.execute('SELECT chat FROM destination WHERE singleton=1').fetchone()[0] != cid:
        raise ValueError('Сменился ID канала')
    print(f"@{bot['username']} → {CHANNEL} ({cid}) · право публикации есть")
    return cid


def prepare(item):
    blocks = list(item['rich_message']['blocks'])
    title = blocks[0]['text']
    if blocks[0]['type'] != 'heading' or not isinstance(title, str) or not title.strip():
        raise ValueError('Нет заголовка')
    title = plain_dashes(title)
    output = [dict(type='heading', size=1, text=dict(type='bold', text=title))]
    files = {}
    if blocks[1]['type'] == 'photo':
        blocks.pop(1)
        encoded, = item['attachments'].values()
        image = base64.b64decode(encoded, validate=True)
        if not image.startswith(b'\xff\xd8') or len(image) > MAX_JPEG_BYTES:
            raise ValueError('Повреждена иллюстрация')
        image = base64.b64decode(fit_photo(encoded))
        files['image'] = ('image.jpg', image, 'image/jpeg')
        output.append(dict(type='photo', photo=dict(type='photo', media='attach://image')))
    if len(blocks) < 3 or not all(b['type'] == 'paragraph' and isinstance(b['text'], str) for b in blocks[1:]):
        raise ValueError('Неполная статья')
    for parts in styled(plain_dashes(b['text']) for b in blocks[1:-1]):
        output.append(dict(type='paragraph', text=parts[0] if len(parts) == 1 else parts))
    label, urls = blocks[-1]['text'].split(': ', 1)
    if label not in ('Автор пишет', 'Источник', 'Источники'):
        raise ValueError('Неизвестный источник')
    links = urls.split(' · ')
    labels = blocks[-1].get('labels')
    if labels is not None and (not isinstance(labels,list) or not 1<=len(labels)==len(links)<=2
                               or not all(isinstance(t,str) and 1<=len(t)<=253 and t.isprintable() for t in labels)):
        raise ValueError('Неверные подписи ссылок')
    for i, url in enumerate(links, 1):
        link = dict(type='url', url=validate_url(url), text=labels[i-1] if labels else 'Источник' if len(links) == 1 else f'Источник {i}')
        output.append(dict(type='paragraph', text=link))
    tag = {'github': '#GitHub', 'ai': '#ИИ'}.get(item['topic'], '#' + SECTIONS[item['topic']])
    output.append(dict(type='paragraph', text=tag))
    return title, json.dumps(dict(blocks=output), ensure_ascii=False), files


def publish(root, db, call, cid, confirm, *, plan=None):
    if plan is None:
        plan = json.loads((root / 'channel-plan.json').read_text())
    if plan.get('dry_run') is not True or not 1 <= len(plan['items']) <= 22:
        raise ValueError('Нет пробного выпуска')
    db.execute('CREATE TABLE IF NOT EXISTS headlines(event TEXT PRIMARY KEY, day TEXT, topic TEXT, headline TEXT)')
    topics = {}
    pending = {}
    print('Выпуск', plan['day'], '· сейчас, без звука, включая резерв. Без оглавлений.')
    for item in plan['items']:
        if 'index' in item:
            continue
        event = item['event']
        if not isinstance(event, str) or not event or event in pending:
            raise ValueError('Неверный идентификатор события')
        row = db.execute('SELECT status,message FROM posts WHERE event=?', (event,)).fetchone()
        if row and row[0] != 'rejected':
            print('Уже опубликовано:' if row[0] == 'sent' else 'Проверить вручную, повтор запрещён:', item['id'], row[1])
            continue
        topics[event] = item['topic']
        pending[event] = prepare(item)
        print(item['id'], json.dumps(pending[event][0], ensure_ascii=False), '·', item['image'])
    if not pending or not confirm(len(pending)):
        print('Новых отправок нет.')
        return
    sent = 0
    for index, (event, (_, rich, files)) in enumerate(pending.items()):
        if index:
            time.sleep(1.2)
        if (root / 'PAUSE').exists():
            print('PAUSE: остановлено')
            return
        # Commit before I/O. On timeout, crash or malformed success, fail closed.
        with db:
            changed = db.execute("""INSERT INTO posts VALUES (?, 'unknown', NULL)
                ON CONFLICT(event) DO UPDATE SET status='unknown' WHERE posts.status='rejected'""", (event,))
            if not changed.rowcount:
                continue
            db.execute('INSERT OR REPLACE INTO headlines VALUES (?,?,?,?)',
                       (event, plan['day'], topics[event], pending[event][0]))
        try:
            result = call('sendRichMessage', dict(chat_id=cid, rich_message=rich, disable_notification='true'), files)
        except Rejected:
            with db:
                db.execute("UPDATE posts SET status='rejected' WHERE event=?", (event,))
            raise
        mid = result['message_id']
        if type(mid) is not int or mid <= 0 or result['chat']['id'] != cid:
            raise RuntimeError('Нужна сверка')
        with db:
            db.execute("UPDATE posts SET status='sent', message=? WHERE event=?", (mid, event))
        sent += 1
        print(f'https://t.me/alcocoola/{mid}' if cid < 0 else 'В личке: ' + str(mid), flush=True)
    return sent


def main():
    root = Path(sys.argv[1])
    from news_prototype import editorial_hourly as queue
    action = sys.argv[2]
    manual = None
    if action in ('story-preview', 'story-publish'):
        manual = json.loads((root.parent / 'manual.json').read_text())
        action = action.removeprefix('story-')
    if action in ('plan', 'queue', 'cancel', 'schedule'):
        return queue.manage(root, action, prepare)
    if action == 'tick':
        pending = queue.due(root, time.time())
        if not pending:
            return
    if action == 'publish' and ((root / 'hourly.json').exists() or (root / 'automatic.json').exists()):
        sys.exit('Есть почасовая очередь. Проверьте ./news queue перед ./news cancel.')
    from news_prototype.editorial_env import read
    settings = read(root.parent)
    token = settings.get('TELEGRAM_TOKEN') or os.getenv('TELEGRAM_TOKEN', '').strip()
    if not token and action == 'tick':
        sys.exit('Нет TELEGRAM_TOKEN')
    if not token:
        with warnings.catch_warnings():
            warnings.simplefilter('error', getpass.GetPassWarning)
            token = getpass.getpass('Токен бота локально (ввод скрыт, не сохраняется): ').strip()
    if not re.fullmatch(r'\d+:[A-Za-z0-9_-]{20,}', token):
        sys.exit('Неверный формат токена')
    with requests.Session() as session, sqlite3.connect(':memory:' if action == 'preview' else root / 'channel-delivery.db') as db:
        session.trust_env = False
        call = telegram(session, token)
        if action == 'preview':
            uid = int(settings.get('NEWS_OWNER_ID', '0'))
            if uid <= 0:
                sys.exit('Укажите NEWS_OWNER_ID через ./news setup')
            chat = call('getChat', dict(chat_id=uid))
            if chat['type'] != 'private' or chat['id'] != uid:
                sys.exit('Нужен личный чат владельца')
            with sqlite3.connect(':memory:') as preview_db:
                preview_db.execute('CREATE TABLE posts(event TEXT PRIMARY KEY,status TEXT,message INTEGER)')
                publish(root, preview_db, call, uid, lambda n: True, plan=manual)
            return
        cid = bind(db, call)
        if action == 'tick':
            return queue.dispatch(root, *pending, lambda plan: publish(root, db, call, cid, bool, plan=plan), time.time)
        if action == 'publish':
            publish(root, db, call, cid, lambda n: input(f'Опубликовать {n} постов? Введите {CHANNEL}: ').strip() == CHANNEL, plan=manual)


if __name__ == '__main__':
    try:
        main()
    except Rejected as exc:
        sys.exit(f'Telegram отказал: HTTP {exc.args[0]}. Отправка остановлена.')
    except PermissionError:
        sys.exit('Проверьте право бота публиковать в канале и доступ к каталогу.')
    except (KeyboardInterrupt, EOFError):
        sys.exit('Остановлено. Перед повтором проверьте канал.')
    except Exception as exc:
        sys.exit(f'Остановлено: {type(exc).__name__}. Проверьте канал и наличие state/channel-plan.json. Неясные отправки не повторяются.')
