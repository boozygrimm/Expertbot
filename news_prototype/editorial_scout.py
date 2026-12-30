"""Trial discovery only. Leads point at originals; they are never evidence themselves."""
import asyncio
import json
import re
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import urlsplit
from xml.etree import ElementTree

import aiohttp

from news_prototype import editorial_intake, article_fetch, general_sources, news_sources, owner_discovery

CHANNELS = {'exploitex': ('Эксплойт', 'technology'), 'ulta_games': ('УЛЬТА', 'games')}
COMMUNITIES = {'opensource': 'technology', 'selfhosted': 'technology', 'LocalLLaMA': 'ai',
               'IndieGaming': 'games', 'WebGames': 'games', 'science': 'science'}
OPTIONS = {'exploitex': '📡 Эксплойт', 'ulta_games': '🎮 УЛЬТА', 'trending': '📈 GitHub Trending',
           'hn': '🗞 Hacker News', **{k: 'r/' + k for k in COMMUNITIES}}
DEFAULTS = dict.fromkeys(OPTIONS, 1) | {'comments': 5}
PROJECTS = ('github_new', 'trend_daily', 'trend_weekly', 'exploitex', 'ulta_games', 'hacker_news',
            *('reddit_' + key for key in COMMUNITIES))


def registry(cfg, watch=None):
    rows = general_sources.builtin_sources()
    for key, (name, topic) in CHANNELS.items():
        if cfg[key]:
            rows.append(dict(id=key, kind='telegram', name=name, location=key, topic_hint=topic))
    for key, topic in COMMUNITIES.items():
        if cfg[key]:
            rows.append(dict(id='reddit_' + key, kind='rss', name='r/' + key, topic_hint=topic,
                             location=f'https://www.reddit.com/r/{key}/hot.json?limit=25'))
    if cfg['trending']:
        for period in ('daily', 'weekly'):
            rows.append(dict(id='trend_' + period, kind='rss', name='GitHub Trending ' + period,
                             topic_hint='github', location='https://github.com/trending?since=' + period))
    watch = watch or {}
    if (not isinstance(watch, dict) or watch.keys() - {'users', 'releases'}
            or any(not isinstance(v, list) or len(v) > 12 for v in watch.values())):
        raise ValueError('Проверьте watch.json: users и releases, до 12 каждого')
    for login in watch.get('users', []):
        if not isinstance(login, str) or not re.fullmatch('[a-zA-Z0-9][a-zA-Z0-9-]{0,38}', login):
            raise ValueError('Проверьте GitHub login')
        rows.append(dict(id='watch_' + login, kind='rss', name='GitHub @' + login, topic_hint='github',
                         location=f'https://api.github.com/users/{login}/events/public?per_page=30'))
    return dict(sources=rows, hacker_news=bool(cfg['hn']), github_repos=watch.get('releases', []))


def project_source(key):
    return key in PROJECTS or key.startswith(('watch_', 'github:'))


def activity(data, since, now):
    for event in json.loads(data)[:30]:
        when = news_sources.parse_date(event['created_at'])
        repo = event['repo']['name']
        if (event['type'] in ('WatchEvent', 'PublicEvent', 'ReleaseEvent', 'ForkEvent') and when
                and since <= when <= now and general_sources.valid_repository(repo)):
            yield dict(title=repo, url='https://github.com/' + repo.lower(), published_at=when.isoformat(),
                       summary='Сигнал активности на GitHub, не дата создания проекта: ' + event['type'])


class Trends(HTMLParser):
    """Only repository headings, never sponsor, contributor or fork links."""
    def __init__(self):
        super().__init__()
        self.heading = False
        self.repos = {}
        self.current = None
        self.description = False

    def handle_starttag(self, tag, attrs):
        if tag == 'h2':
            self.heading = True
        if tag == 'a' and self.heading:
            name = (dict(attrs).get('href') or '').lstrip('/')
            if general_sources.valid_repository(name):
                self.current = name
                self.repos[name] = ''
        if tag == 'p' and self.current:
            self.description = True

    def handle_endtag(self, tag):
        if tag == 'h2':
            self.heading = False
        if tag in ('p', 'article'):
            self.description = False
            self.current = None

    def handle_data(self, text):
        if self.description:
            self.repos[self.current] += text


def trends(data, now):
    parser = Trends()
    parser.feed(data.decode())
    if not parser.repos:
        raise ValueError('Нет списка Trending')
    # This dates the chart, not the creation or release of the project.
    day = now.astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    for repo, description in list(parser.repos.items())[:25]:
        yield dict(title=repo, url='https://github.com/' + repo.lower(), published_at=day.isoformat(),
                   summary='GitHub Trending, не дата релиза. ' + ' '.join(description.split())[:1100])


def original(url):
    try:
        url = owner_discovery.canonical_url(url)
    except (ValueError, article_fetch.ArticleError):
        return None
    parts = urlsplit(url)
    if parts.hostname in ('t.me', 'telegram.me', 'www.reddit.com', 'reddit.com', 'redd.it', 'i.redd.it', 'v.redd.it'):
        return None
    if parts.hostname == 'github.com' and general_sources.valid_repository(parts.path.strip('/')):
        return 'https://github.com/' + parts.path.strip('/').lower()
    if not parts.query and not re.search(r'\.(exe|apk|zip|dmg|msi|rar|tar|gz|deb|pdf)$', parts.path, re.I):
        return url


def link_rank(url):
    parts = urlsplit(url)
    if (parts.hostname in ('github.com', 'store.steampowered.com') or
            parts.hostname in ('www.nexusmods.com', 'nexusmods.com') and '/mods/' in parts.path):
        return 0
    if ('/images/' in parts.path or parts.hostname in ('youtu.be', 'www.youtube.com')
            or re.search(r'(?i)\.(png|jpg|webp|mp4)$', parts.path)):
        return 2
    return 1


def resource(page, rows):
    """A lead dates discovery, never a product launch. Require matching on-page identity."""
    if (not any(r['source_id'] in CHANNELS for r in rows) or page.get('resolved') != page['url']
            or page.get('declared') != page['url'] or page['metadata'].get('published_at')
            or not editorial_intake.usable(page['text']) or editorial_intake.risk_flags(page['text'])):
        return None
    parts = urlsplit(page['url'])
    host = parts.hostname or ''
    if parts.scheme != 'https' or link_rank(page['url']) == 2:
        return None
    name = host.removeprefix('www.').split('.')[0]
    text = page['text'].casefold()
    title = rows[0]['title'].casefold()
    if ((host == 'store.steampowered.com' and parts.path.startswith('/app/')) or
            (host in ('www.nexusmods.com','nexusmods.com') and '/mods/' in parts.path)):
        if len(set(re.findall(r'[a-z]{4,}', title)) & set(re.findall(r'[a-z]{4,}', text))) >= 2:
            return host
    elif (len(name) >= 5 and name in title and name in text and
          re.fullmatch(r'/(?:[a-z]{2}/)?(?:download|app|demo)?/?', parts.path)):
        return host


def telegram(data, channel, since, now):
    parser = owner_discovery.ChannelParser(channel)
    parser.feed(data.decode(errors='replace'))
    if not parser.posts:
        raise ValueError('Нет постов')
    for post in parser.posts:
        date = news_sources.parse_date(post.get('date') or '')
        text = ' '.join(''.join(post['parts']).split())
        links = post.get('links', [])
        if not date or not since <= date <= now or not text:
            continue
        if re.search(r'\b(реклама|erid)\b', ' '.join([text, *links]), re.I):
            continue
        for url in sorted(filter(None, map(original, links)), key=link_rank):
            if url:
                yield dict(title=text[:160], post_text=text, url=url, published_at=date.isoformat(),
                           thread='https://t.me/' + post['post'])
                break


def reddit(data, since, now):
    for child in json.loads(data)['data']['children'][:25]:
        post = child['data']
        if post.get('stickied') or post.get('over_18') or post.get('promoted') or post.get('is_self'):
            continue
        created = datetime.fromtimestamp(post['created_utc'], timezone.utc)
        url = original(post.get('url') or '')
        if url and since <= created <= now and re.fullmatch('[a-z0-9]{2,12}', post['id']):
            yield dict(title=post['title'], url=url, published_at=created.isoformat(),
                       thread='https://www.reddit.com/comments/' + post['id'])


def reddit_feed(data, since, now):
    # Reddit Atom points to the discussion; the external target is the [link] anchor.
    feed = news_sources.parse_feed(data, 'reddit', since=since, now=now, feeds={'reddit': ('Reddit', '')})
    entries = {link.get('href'): n.findtext(news_sources.ATOM + 'content') or ''
               for n in ElementTree.fromstring(data).findall(news_sources.ATOM + 'entry')
               for link in n.findall(news_sources.ATOM + 'link')}
    for item in feed:
        thread = re.search(r'/comments/([a-z0-9]{2,12})/', item['url'])
        link = re.search(r'<a href="(https://[^"<>]{1,500})">\[link\]</a>', entries.get(item['url'], ''))
        url = original(link[1]) if link else None
        if thread and url:
            yield dict(title=item['title'], url=url, published_at=item['published_at'],
                       thread='https://www.reddit.com/comments/' + thread[1])


def article_author(page, rows, policies):
    """The lead timestamp is not the article date. Only accept an attributable original."""
    if (not any(r['source_id'] in PROJECTS for r in rows) or any(r['source_id'] in policies for r in rows)
            or page.get('flags') not in ([], ['check_date']) or page.get('resolved') != page['url']
            or page.get('declared') != page['url'] or not editorial_intake.usable(page['text'])):
        return None
    meta = page['metadata']
    if not meta.get('article_markup') or not meta.get('author') or not meta.get('canonical'):
        return None
    published = news_sources.parse_date(meta.get('published_at') or '')
    if not published or published > datetime.fromisoformat(page['published_at']):
        return None
    record = meta.get('matched_article') or meta.get('article_byline') or {}
    if (record.get('title') and record == dict(url=page['url'], author=meta['author'],
            title=record['title'], date=meta['published_at'])):
        return meta['author']


class RedditPaused(ValueError):
    pass


class Scout:
    """One collection cycle. Thread pointers stay out of revision hashes."""
    def __init__(self):
        self.threads = {}
        self.origins = {}
        self.posts = {}
        self.fallback = []
        self.reddit_lock = asyncio.Lock()
        self.reddit_paused = False

    async def community(self, key, location, get, since, now):
        async with self.reddit_lock:
            if self.reddit_paused:
                raise RedditPaused('HTTP 429')
            try:
                try:
                    return list(reddit(await get(location), since, now))
                except (ValueError, KeyError, TypeError, aiohttp.ClientError) as exc:
                    if str(exc) == 'HTTP 429':
                        raise
                    self.fallback.append(key)
                    base = location.split('hot.json')[0]
                    try:
                        feed = await get(base + '.rss')
                    except owner_discovery.DiscoveryFetchError as err:
                        if str(err) != 'HTTP 404':
                            raise
                        feed = await get(base + 'new/.rss')
                    return list(reddit_feed(feed, since, now))
            except owner_discovery.DiscoveryFetchError as exc:
                self.reddit_paused = str(exc) == 'HTTP 429'
                raise

    async def read(self, source, get, since, now):
        key, location = source['id'], source['location']
        if key in CHANNELS:
            items = telegram(await get('https://t.me/s/' + location), location, since, now)
        elif key.startswith('trend_'):
            items = trends(await get(location), now)
        elif key.startswith('watch_'):
            items = activity(await get(location), since, now)
        elif key.startswith('reddit_'):
            items = await self.community(key, location, get, since, now)
        elif key == 'hacker_news':
            data = await get(location)
            # parse_feed rejects entities and doctypes before we read comment pointers.
            items = news_sources.parse_feed(data, key, since=since, now=now, feeds={key: (source['name'], location)})
            discussions = {n.findtext('link'): n.findtext('comments') for n in ElementTree.fromstring(data).findall('./channel/item')}
            for item in items:
                item['thread'] = discussions.get(item['url'])
        else:
            return None
        rows = []
        for item in items:
            text = item.pop('post_text', None)
            thread = item.pop('thread', None)
            if thread:
                try:
                    url = owner_discovery.canonical_url(item['url'])
                except (article_fetch.ArticleError, ValueError):
                    continue
                self.threads.setdefault(url, {})[key] = thread
                if (text and key in CHANNELS and re.fullmatch(r'https://t\.me/' + key + r'/[0-9]+', thread)
                        and editorial_intake.usable(text) and not editorial_intake.risk_flags(text)):
                    self.posts[url, key, item['title'], news_sources.parse_date(item['published_at'])] = (thread, text)
            rows.append(item | {'source': source['name']})
        return rows


def restore_posts(db, scout, docs, reasons):
    """Use the actual public report, never an invented summary of an inaccessible site."""
    for ref, status in reasons.items():
        if status not in ('unavailable', 'extraction_flags') or ref in docs:
            continue
        for row in db.execute('SELECT p.*, ps.source_id FROM publications p JOIN publication_sources ps USING(revision) WHERE revision=?', (ref,)):
            url, author = row['url'], row['source_id']
            key = (url, author, row['title'], datetime.fromisoformat(row['published_at']))
            if key not in scout.posts:
                continue
            origin, text = scout.posts[key]
            docs[ref] = dict(url=url, origin=origin, author=author, published_at=row['published_at'],
                             text=text, full_text=True, primary=False, channel_report=True)
            reasons[ref] = 'channel_report'
            break
