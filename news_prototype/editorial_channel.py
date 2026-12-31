"""Offline channel rehearsal. No Telegram client, scheduling daemon or delivery state."""
import asyncio
import base64
from html import escape
import json
import hashlib
import re
import os
from pathlib import Path
import tempfile
from urllib.parse import urlsplit

from news_prototype.editorial_layout import html_body, fit_photo
from news_prototype.editorial_preview import SECTIONS

from news_prototype import editorial_scout

DEFAULTS = editorial_scout.DEFAULTS | dict(start=420, morning=480, evening=1230, spacing=60, jitter=10, images='auto', batches=8, reviews=15, shelf=3, threshold=7, spread=1, editor=0, writer=1, pack=5)


def settings(root):
    path = root / 'channel.json'
    raw = json.loads(path.read_text()) if path.is_file() else {}
    return validated(raw)


def validated(raw):
    if not isinstance(raw, dict) or raw.keys() - DEFAULTS.keys():
        raise ValueError('Неизвестные настройки канала')
    cfg = DEFAULTS | raw
    if (any(type(cfg[k]) is not int for k in DEFAULTS if k != 'images')
            or any(cfg[k] not in (0, 1) for k in editorial_scout.OPTIONS) or not 0 <= cfg['comments'] <= 5
            or cfg['editor'] not in (0, 1) or cfg['writer'] not in (0, 1) or cfg['pack'] not in (5, 10, 15)
            or cfg['spread'] not in (0, 1) or not 1 <= cfg['shelf'] <= 7 or not 6 <= cfg['threshold'] <= 9
            or not 0 <= cfg['start'] < cfg['morning'] < cfg['evening'] <= 1440
            or not 0 <= cfg['jitter'] <= 30 or not 30 <= cfg['spacing'] <= 360 or not 1 <= cfg['batches'] <= 16
            or not 1 <= cfg['reviews'] <= 20 or cfg['images'] not in ('auto', 'original', 'art', 'off')):
        raise ValueError('Проверьте расписание и параметры канала')
    return cfg


def interval(cfg, day, event):
    # Reopening a preview must not reshuffle its slots.
    spread = min(cfg.get('jitter', 0), cfg['spacing'] // 3)
    value = int.from_bytes(hashlib.sha256(f'{day}:{event}'.encode()).digest()[:4], 'big')
    return cfg['spacing'] + value % (2 * spread + 1) - spread


def paced(cfg, minute, count):
    """Spread a sparse edition, leaving a margin at closing. Zero jitter means fixed cadence."""
    if not cfg['spread'] or not cfg['jitter'] or count < 2:
        return cfg
    room = cfg['evening'] - minute
    spacing = (room - min(60, room // 6)) // (count - 1) - cfg['jitter']
    return cfg | {'spacing': max(cfg['spacing'], spacing)}


def schedule(posts, now, cfg):
    """Minutes of local day. Never backdate drafts or invent public message IDs."""
    minute = max(cfg['start'], now.hour * 60 + now.minute + 1)
    cfg = paced(cfg, minute, len(posts))
    remaining = iter(posts)
    post = next(remaining, None)
    for end, title in [(cfg['morning'], 'Утренний выпуск'), (cfg['evening'], 'Вечерний выпуск')]:
        links = []
        while post and minute < end:
            yield dict(post, minute=minute)
            links.append((post['id'], post['headline']))
            minute += max(30, interval(cfg, now.date(), post['event']))
            post = next(remaining, None)
        if links:
            yield dict(minute=end, title=title, links=links)
            minute = max(minute, end + 1)
    if post:
        for draft in [post, *remaining]:
            yield dict(draft, minute=None)


def rich_blocks(post, attachment):
    blocks = [dict(type='heading', size=1, text=post['headline'])]
    if attachment:
        blocks.append(dict(type='photo', photo=dict(type='photo', media='attach://' + attachment)))
    blocks.extend(dict(type='paragraph', text=line) for line in post['story'].splitlines()[1:] if line)
    if post.get('buttons'):
        buttons = post['buttons']
        blocks[-1]['text'] = ('Источник: ' if len(buttons)==1 else 'Источники: ') + ' · '.join(buttons)
        blocks[-1]['labels'] = list(buttons.values())
    return blocks


async def picture(post, pages, mode):
    if mode in ('auto', 'original'):
        for ref in post['refs']:
            media = pages.get(ref, {}).get('media') or {}
            if media.get('kind') not in ('article_image', 'photo', 'video_thumbnail'):
                continue
            try:
                from news_prototype.news_image_fetch import fetch_thumbnail
                jpeg = await asyncio.wait_for(fetch_thumbnail(media['url'], article=media['kind'] == 'article_image'), 8)
                return fit_photo(jpeg), 'original'
            except Exception:
                # Optional art must never discard a finished article.
                continue
    return '', 'none'


async def render(root, posts, pages, now, cfg, paused):
    from news_prototype.editorial_art import Artist
    artist = Artist(root)
    seen = set()
    manifest = []
    items = list(schedule(posts, now, cfg))
    counts = dict(posts=len(posts), original=0, art=0, none=0, drafts=0)
    logo = Path(__file__).with_name('alkokula.jpg')
    badge = ''
    if logo.is_file():
        data = base64.b64encode(logo.read_bytes()).decode('ascii')
        badge = f'<img alt="Главред" src="data:image/jpeg;base64,{data}">'
    html = ['''<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src data:;style-src 'unsafe-inline'">
    <title>Алкокула пера и ни пуха</title><style>body{max-width:650px;margin:auto;padding:18px;background:#102434;color:#ffca70;font:16px system-ui}
    header{display:flex;gap:16px;align-items:center;border-bottom:1px solid #836c4f;padding:12px 0 20px}
    header img{width:84px;border-radius:50%}h1{font:bold clamp(23px,5vw,34px) Georgia;margin:6px 0}
    header small{color:#c6c7c8;letter-spacing:1px;font-size:11px}nav{border-left:6px solid #ffa454}
    article,nav{background:#fff8e7;color:#182635;border-radius:18px;margin:22px 0;padding:22px;overflow-wrap:anywhere}
    h2{font: bold 30px Georgia}p{white-space:pre-line;font:20px/1.45 Georgia}img,svg{width:100%;border-radius:10px}
    a{color:#036572}small{color:#765022}nav a{display:block;margin:12px 0}</style>
    <header>''', badge, '<div><small>МАКЕТ · НСК · НЕ ОТПРАВЛЕНО</small><h1>Алкокула пера и ни пуха</h1>',
            now.strftime('%d.%m.%Y'), '</div></header>']
    for item in items:
        at = item['minute']
        entry = dict(minute=at, draft=at is None)
        manifest.append(entry)
        stamp = 'В резерве' if at is None else f'{at//60:02}:{at%60:02}'
        if 'links' in item:
            entry.update(index=item['links'], title=item['title'])
            html.append(f'<nav>{stamp} · {item["title"]}')
            html.extend(f'<a href="#p{i}">{escape(title)}</a>' for i, title in item['links'])
            html.append('</nav>')
            continue
        counts['drafts'] += int(at is None)
        stopped = paused()
        image, kind = await picture(item, pages, 'off' if stopped else cfg['images'])
        reason = 'paused' if stopped else ('images_off' if cfg['images']=='off' else 'no_original')
        if image in seen:
            reason = 'duplicate'
            image, kind = '', 'none'
        if not image and cfg['images'] in ('auto', 'art') and not paused():
            try:
                art = await artist.draw(item)
                reason = 'duplicate' if art else artist.reason
                if art and art not in seen:
                    image, kind = art, 'art'
            except Exception as exc:
                reason = 'art_error'
                category = re.match(r'HTTP [1-5]\d\d category=(flagged|forbidden|availability|http_availability|unknown_rejection) ',str(exc))
                if category:
                    reason = category[1]
                artist.reason = 'disabled_after_error'
                artist.enabled = False
                counts['art_error'] = type(exc).__name__
                status = re.match(r'HTTP ([1-5]\d\d)\b', str(exc))
                if status:
                    counts['art_http'] = int(status[1])
        if image:
            seen.add(image)
        else:
            counts.setdefault('missing_images',{})[str(item['id'])] = reason
            entry['image_reason'] = reason
        counts['flux_attempts'] = artist.calls
        attachment = f"photo{item['id']}" if image else None
        entry.update(id=item['id'], writer=item['writer'], event=item['event'], topic=item['topic'], image=kind,
                     selection_score=item.get('selection_score'),
                     rich_message=dict(blocks=rich_blocks(item, attachment)),
                     attachments={attachment: image} if image else {})
        if image:
            alt = 'Из источника' if kind == 'original' else 'Редакционный рисунок'
            image = f'<img alt="{alt}" src="data:image/jpeg;base64,{escape(image)}">'
        counts[kind] += 1
        label = SECTIONS[item['topic']]
        text, _ = item['story'].rsplit('\n', 1)
        heading, body = text.split('\n', 1)
        links = [f'<a rel="noreferrer" href="{escape(url)}">{escape(item.get("buttons",{}).get(url) or urlsplit(url).hostname or "Ссылка")}</a>'
                 for url in item['urls'] if url.startswith('https://')]
        html.append(f'<article id="p{item["id"]}"><small>{stamp} · {label}</small><h2>{escape(heading)}</h2>'
                    f'{image}{html_body(body.splitlines())}{" · ".join(links)}</article>')
    with tempfile.NamedTemporaryFile(dir=root, mode='w', encoding='utf-8', delete=False) as f:
        json.dump(dict(dry_run=True, day=now.date().isoformat(), items=manifest), f, ensure_ascii=False)
    os.replace(f.name, root / 'channel-plan.json')
    with tempfile.NamedTemporaryFile(dir=root, mode='w', encoding='utf-8', delete=False) as f:
        f.write('\n'.join(html) + '</html>')
    os.replace(f.name, root / 'channel.html')
    return counts


if __name__ == '__main__':
    import sys
    directory = Path(sys.argv[1])
    if len(sys.argv) == 3:
        cfg = settings(directory)
        changes = json.loads(sys.argv[2])
        if not isinstance(changes, dict):
            raise ValueError('Нужен JSON-объект')
        with tempfile.TemporaryDirectory(dir=directory) as tmp:
            path = Path(tmp) / 'channel.json'
            path.write_text(json.dumps(cfg | changes))
            settings(Path(tmp))
            path.replace(directory / 'channel.json')
    print(json.dumps(settings(directory), ensure_ascii=False))
