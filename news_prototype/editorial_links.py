"""Keep the reporting trail separate from the reader's destination."""
import re
from urllib.parse import urljoin, urlsplit, unquote

from news_prototype.article_fetch import ArticleError
from news_prototype.owner_discovery import canonical_url

PROMPT = (' destinations — варианты перехода, не источники фактов. Добавь в JSON поле actions: '
          '[{"id":1,"label":"Открыть карту"}]. Выбери по номеру одну ссылку прямо на предмет статьи: '
          'поиграть, попробовать сервис, посмотреть проект или исследование. Придумай короткую живую '
          'подпись именно для этой статьи, без URL, до 48 знаков. Не обещай запуск, если там только описание. '
          'Сверь id с назначением: repository — код, homepage — сайт проекта, telegram_post — только сообщение канала, не игра. '
          'Если в канале есть прямой адрес предмета, выбирай его, не пост. '
          'Вторую добавь только для другого полезного действия, например код к демонстрации. '
          'Не дублируй обзор, если есть сам предмет. Если его нет — выбери наиболее содержательный источник. '
          'Чужие собственные наблюдения, эксклюзивы и выводы атрибутируй в тексте. Если канал только '
          'помог найти прочитанный тобой первоисточник, не начинай с отчёта о канале. ')


def safe(raw):
    try:
        url = canonical_url(raw)
        parts = urlsplit(url)
        path = unquote(parts.path).lower()
        if (len(url)>500 or re.search(r'(?:^|&)(?:redirect|url|target|next|download)=',parts.query,re.I) or re.search(r'\.(exe|zip|rar|7z|apk|msi|dmg|pkg|iso|deb|sh|bat|ps1|tar|gz|bin|scr|jpg|png|svg|webp)(?:$|/)',path)
                or '/releases/download/' in path or parts.hostname in {'bit.ly','t.co','tinyurl.com','goo.gl'}):
            return None
        return url
    except (ArticleError,ValueError,TypeError):
        return None


def outgoing(page):
    meta = page.get('metadata',{})
    raw = list(meta.get('article_links') or [])
    if meta.get('kind')=='telegram':
        raw.extend(re.findall(r'https://[^\s<>"«]+',page.get('text','')))
    links = []
    for value in raw:
        if not isinstance(value,str) or not value.startswith(('https://','/')):
            continue
        try:
            url = safe(urljoin(page['url'],value.rstrip('.,!);»')))
        except ValueError:
            continue
        if not url or url==page['url'] or url in links:
            continue
        parts = urlsplit(url)
        if (parts.hostname in {'t.me','telegram.me','x.com','twitter.com','facebook.com','discord.gg'}
                or (parts.query and not (parts.hostname=='play.google.com' and re.fullmatch(r'id=[\w.]+',parts.query)))
                or re.search(r'/(?:login|signup|share|redirect|go|out|download)(?:/|$)',parts.path,re.I)):
            continue
        links.append(url)
        if len(links)==12:
            break
    return links


def role(url, kind):
    host = urlsplit(url).hostname
    if host in ('t.me','telegram.me'):
        return 'telegram_post'
    if host=='github.com':
        return 'repository'
    if host=='store.steampowered.com':
        return 'steam'
    return kind


def choices(docs,refs):
    pool = {}
    for ref in refs:
        doc = docs[ref]
        source = doc['origin'] if doc.get('channel_report') else doc['url']
        for raw in (doc.get('linked_url'),source):
            url = safe(raw) if raw else None
            if url:
                pool.setdefault(url.rstrip('/'),(url,'document'))
    for ref in refs:
        doc = docs[ref]
        links = list(doc.get('outgoing',[]))
        if doc.get('channel_report'):
            target = safe(doc['url'])
            if target and role(target,'site')!='telegram_post':
                pool.setdefault(target.rstrip('/'),(target,'subject'))
        for raw in links:
            url = safe(raw)
            if url:
                pool.setdefault(url.rstrip('/'),(url,'homepage' if urlsplit(doc['url']).hostname=='github.com' else 'link'))
    return [dict(id=i,url=url,kind=kind,role=role(url,kind)) for i,(url,kind) in enumerate(pool.values(),1)][:24]


def select(pool,actions):
    selected = {}
    for row in actions[:2] if isinstance(actions,list) else []:
        if not isinstance(row,dict):
            continue
        i,label = row.get('id'),row.get('label')
        if (type(i) is not int or not 1<=i<=len(pool) or not isinstance(label,str)
                or not re.fullmatch(r'[\wА-Яа-яЁё «»!?(),:—–\-]{2,48}',label.strip())
                or not any(c.isalpha() for c in label) or label.strip() in selected.values()):
            continue
        selected.setdefault(pool[i-1]['url'],label.strip())
    if len(selected)==1 and role(next(iter(selected)),'site')=='telegram_post':
        targets = [o['url'] for o in pool if o['kind']=='subject']
        if len(targets)==1:
            selected = {targets[0]:urlsplit(targets[0]).hostname}
    if not selected:
        for option in pool:
            if option['kind']=='document':
                selected[option['url']] = urlsplit(option['url']).hostname.removeprefix('www.')
                break
    return align(selected)


def align(selected):
    # Correct only unambiguous swaps inside an already selected pair. Never invent a destination.
    by_role = {role(url,'site'):url for url in selected}
    repo, site = by_role.get('repository'), by_role.get('site')
    if repo and site and re.search(r'github|гитхаб|исходник|\bкод\b',selected[site],re.I) and re.search(
            r'демо|попробовать|браузер|онлайн',selected[repo],re.I):
        return {site:selected[repo],repo:selected[site]}
    result = {}
    for url,label in selected.items():
        kind = role(url,'site')
        if kind=='telegram_post':
            if any(k!='telegram_post' for k in by_role) or result:
                continue
            label = 'Открыть пост в Telegram'
        elif kind=='repository' and re.search(r'демо|в браузере|играть онлайн',label,re.I):
            label = 'Открыть репозиторий'
        elif kind!='repository' and re.search(r'github|гитхаб',label,re.I):
            label = urlsplit(url).hostname
        result[url] = label
    return result
