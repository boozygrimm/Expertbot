"""Optional discussion context. No comment is a source document or fetch instruction."""
import asyncio
import json
import re

import aiohttp

from news_prototype import news_sources, owner_discovery, general_sources


def suggestions(docs):
    """Keep named alternatives for manual inspection; never crawl comment links."""
    seen = {doc['url'].lower() for doc in docs.values()}
    result = []
    for doc in docs.values():
        for row in doc.get('discussion', []):
            for name in re.findall(r'https://github\.com/([\w.-]+/[\w.-]+)', row['text']):
                url = 'https://github.com/' + name.lower().rstrip('.')
                if url not in seen and general_sources.valid_repository(url.removeprefix('https://github.com/')):
                    result.append(dict(url=url, via=row['url']))
                    seen.add(url)
    return result[:20]


async def candidates(thread, get):
    hn = re.fullmatch(r'https://news\.ycombinator\.com/item\?id=(\d{1,12})', thread)
    if hn:
        url = 'https://hn.algolia.com/api/v1/items/' + hn[1]
        for row in json.loads(await get(url))['children'][:25]:
            if row.get('author') and row.get('text') and type(row.get('id')) is int:
                yield row['author'], row['text'], 'https://news.ycombinator.com/item?id=' + str(row['id'])
    elif re.fullmatch(r'https://www\.reddit\.com/comments/[a-z0-9]{2,12}', thread):
        data = json.loads(await get(thread + '.json?sort=top&limit=20&depth=1&raw_json=1'))
        for child in data[1]['data']['children'][:20]:
            row = child['data']
            if (child['kind'] == 't1' and not row.get('stickied') and row.get('author') not in
                    (None, '[deleted]', 'AutoModerator') and re.fullmatch('[a-z0-9]{1,12}', row['id'])):
                yield row['author'], row['body'], thread + '/_/' + row['id']


async def enrich(docs, threads, limit, paused, fetch=None):
    if not limit or not threads:
        return {}
    stats = {}
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=5), trust_env=False,
            auto_decompress=False, headers={'Accept-Encoding': 'identity', 'User-Agent': 'Expertbot-NewsTrial/1.0'},
            cookie_jar=aiohttp.DummyCookieJar()) as session:
        async def get(url):
            return await (fetch or owner_discovery._fetch)(session, url)

        for doc in docs.values():
            unique = {}
            for key, thread in sorted(threads.get(doc['url'], {}).items()):
                if key != 'hacker_news' and not key.startswith('reddit_'):
                    continue
                if len(stats) >= 8 or paused():
                    break
                try:
                    count = 0
                    async for author, body, url in candidates(thread, get):
                        text = news_sources.clean_text(body, 400)
                        if len(text) < 65 or re.search(r'\b(promo code|referral|affiliate)\b', text, re.I):
                            continue
                        unique.setdefault(text.casefold(), dict(author=author[:60], text=text, url=url))
                        count += 1
                    stats[thread] = count
                except (aiohttp.ClientError, TimeoutError, OSError, ValueError, TypeError, KeyError,
                        IndexError, AttributeError, owner_discovery.DiscoveryFetchError) as exc:
                    stats[thread] = type(exc).__name__
            if unique:
                def relevance(row):
                    return len(set(re.findall(r'\b(?:tested|using|alternative|instead|works|failed|requires|bug|linux|windows|\d+)\b', row['text'].lower())))
                doc['discussion'] = sorted(unique.values(), key=relevance, reverse=True)[:limit]
    return stats
