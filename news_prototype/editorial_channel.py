"""Offline channel rehearsal. No Telegram client, scheduling daemon or delivery state."""
import asyncio
import base64
from html import escape
import json
import os
from pathlib import Path
import tempfile
from urllib.parse import urlsplit

from news_prototype.editorial_layout import html_body, fit_photo
from news_prototype.editorial_preview import SECTIONS

DEFAULTS = dict(start=420, morning=480, evening=1230, spacing=45, images='auto', batches=8, reviews=15)


def settings(root):
    path = root / 'channel.json'
    raw = json.loads(path.read_text()) if path.is_file() else {}
    if not isinstance(raw, dict) or raw.keys() - DEFAULTS.keys():
        raise ValueError('Неизвестные настройки канала')
    cfg = DEFAULTS | raw
    if (any(type(cfg[k]) is not int for k in DEFAULTS if k != 'images')
            or not 0 <= cfg['start'] < cfg['morning'] < cfg['evening'] < 1440
            or not 1 <= cfg['spacing'] <= 360 or not 1 <= cfg['batches'] <= 16
            or not 1 <= cfg['reviews'] <= 20 or cfg['images'] not in ('auto', 'original', 'art', 'off')):
        raise ValueError('Проверьте расписание и параметры канала')
    return cfg


def schedule(posts, now, cfg):
    """Minutes of local day. Never backdate drafts or invent public message IDs."""
    minute = max(cfg['start'], now.hour * 60 + now.minute + 1)
    remaining = iter(posts)
    post = next(remaining, None)
    for end, title in [(cfg['morning'], 'Утренний выпуск'), (cfg['evening'], 'Вечерний выпуск')]:
        links = []
        while post and minute < end:
            yield dict(post, minute=minute)
            links.append((post['id'], post['headline']))
            minute += cfg['spacing']
            post = next(remaining, None)
        if links:
            yield dict(minute=end, title=title, links=links)
            minute = max(minute, end + 1)
    if post:
        for draft in [post, *remaining]:
            yield dict(draft, minute=None)


def drawing(topic):
    """Local ink plates. No remote fonts, image API, tracking pixels or external files."""
    from PIL import Image, ImageDraw
    from io import BytesIO
    from news_prototype.news_image_codec import make_thumbnail
    ink, paper, blue = '#132337', '#fff4db', '#589caa'
    sky = dict(science='#7cd3b9', technology='#ffa454', github='#c4a6ed', games='#fc8779')
    image = Image.new('RGB', (1200, 440), sky[topic])
    d = ImageDraw.Draw(image)
    d.ellipse((710, 22, 1106, 418), paper)
    d.polygon([(0, 440), (120, 245), (240, 184), (200, 28), (352, 150), (509, 143),
               (659, 209), (589, 251), (380, 264), (584, 321), (452, 431), (396, 450)], blue, ink, 11)
    for x in (435, 490, 545):
        d.polygon([(x, 261), (x+57, 257), (x+31, 298)], paper, ink, 6)
    d.chord((323, 141, 477, 245), 0, 180, paper, ink, 10)
    d.ellipse((419, 190, 446, 218), ink)
    for x in (162, 196, 230):
        d.line((x, 271, x+24, 324), ink, 10)
    if topic == 'games':
        d.rounded_rectangle((763, 149, 1053, 291), 64, ink)
        d.line((799, 221, 875, 221), paper, 22)
        d.line((837, 183, 837, 259), paper, 22)
        for x, y in ((939, 222), (989, 181)):
            d.ellipse((x, y, x+32, y+32), sky[topic])
    elif topic == 'science':
        d.polygon([(875, 95), (941, 95), (941, 193), (1024, 338), (792, 338), (875, 193)], blue, ink, 12)
        d.line((845, 95, 971, 95), ink, 16)
        for x, y in ((863, 290), (904, 243), (931, 303)):
            d.ellipse((x, y, x+17, y+17), paper)
    else:
        d.rounded_rectangle((767, 118, 1049, 309), 16, ink)
        d.line((800, 333, 1016, 333), ink, 16)
        if topic == 'github':
            d.line([(812, 170), (865, 211), (812, 252)], paper, 15)
            d.line((889, 251, 988, 251), paper, 14)
        else:
            d.ellipse((846, 150, 970, 274), sky[topic])
            d.ellipse((878, 182, 938, 242), ink)
    with BytesIO() as out:
        image.save(out, format='PNG')
        return make_thumbnail(out.getvalue())


def rich_blocks(post, attachment):
    blocks = [dict(type='heading', size=1, text=post['headline'])]
    if attachment:
        blocks.append(dict(type='photo', photo=dict(type='photo', media='attach://' + attachment)))
    blocks.extend(dict(type='paragraph', text=line) for line in post['story'].splitlines()[1:] if line)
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
                break
    if mode in ('auto', 'art'):
        try:
            return drawing(post['topic']), 'art'
        except (ImportError, ValueError, OSError):
            pass
    return '', 'none'


async def render(root, posts, pages, now, cfg, paused):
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
        image, kind = await picture(item, pages, 'off' if paused() else cfg['images'])
        attachment = f"photo{item['id']}" if image else None
        entry.update(id=item['id'], writer=item['writer'], event=item['event'], topic=item['topic'], image=kind,
                     rich_message=dict(blocks=rich_blocks(item, attachment)),
                     attachments={attachment: image} if image else {})
        if image:
            alt = 'Из источника' if kind == 'original' else 'Редакционный рисунок'
            image = f'<img alt="{alt}" src="data:image/jpeg;base64,{escape(image)}">'
        counts[kind] += 1
        label = SECTIONS[item['topic']]
        text, attribution = item['story'].rsplit('\n', 1)
        heading, body = text.split('\n', 1)
        links = [f'<a rel="noreferrer" href="{escape(url)}">{escape(urlsplit(url).hostname or "Ссылка")}</a>'
                 for url in item['urls'] if url.startswith('https://')]
        html.append(f'<article id="p{item["id"]}"><small>{stamp} · {label}</small><h2>{escape(heading)}</h2>'
                    f'{image}{html_body(body.splitlines())}{escape(attribution.partition(":")[0])}: {" · ".join(links)}</article>')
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
