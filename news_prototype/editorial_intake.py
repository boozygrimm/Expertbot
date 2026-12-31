"""Bounded editorial reads; no downloads from README links."""
import asyncio
import html
import aiohttp
import re
from urllib.parse import urljoin, urlsplit

from news_prototype import article_fetch, news_sources
from news_prototype.owner_discovery import canonical_url

# Exact publisher hosts and article paths only. No shorteners or download endpoints.
PUBLISHERS = {
    'ru3dnews': ('3dnews.ru', r'/\d{6,9}(?:/[\w-]+)?/?'),
    'rozetked': ('rozetked.me', r'/news/\d+-[\w-]+/?'),
    'nsmag': ('naked-science.ru', r'/article/[\w-]+/[\w-]+/?'),
    'stopgamenews': ('stopgame.ru', r'/newsdata/\d+(?:/[\w-]+)?/?'),
    'habr_com_news': ('habr.com', r'/ru/(?:companies/[\w-]+/)?(?:news|articles)/\d+/?'),
    'igromania': ('www.igromania.ru', r'/news/\d+/[\w-]+/?'),
    'kommersant': ('www.kommersant.ru', r'/doc/\d+/?'),
    'nplusone': ('nplus1.ru', r'/news/\d{4}/\d+/\d+/[\w-]+/?'),
}


def risk_flags(text):
    clean = re.sub('[\u200b-\u200f\ufeff]', '', html.unescape(text)).casefold()
    flags = []
    if re.search(r'href\s*=\s*["\'][^"\'\n]{0,500}&#', text, re.I):
        flags.append('encoded_link')
    if re.search(r'(?:password.{0,30}(?:zip|archive)|(?:zip|archive).{0,30}password|пароль.{0,25}архив)', clean):
        flags.append('archive_password')
    if 'smartscreen' in clean and re.search(r'run anyway|выполнить в любом случае', clean):
        flags.append('bypass_warning')
    if len(re.findall(r'\bsetup(?:\.exe)?\b', clean)) >= 4 and 'archive' in clean:
        flags.append('repeated_setup')
    return flags


def links(page):
    meta = page.get('metadata', {})
    if meta.get('kind') == 'telegram':
        targets = [PUBLISHERS.get(meta.get('author', '').lower())]
    else:
        targets = list(PUBLISHERS.values()) + [('www.moddb.com', r'/(?:groups|mods|games)/[\w-]+/(?:features|news)/[\w-]+/?')]
    candidates = list(meta.get('article_links') or [])
    if meta.get('kind') == 'telegram':
        # Some public cards contain plain URLs instead of anchors.
        candidates.extend(u.rstrip('.,!);»') for u in re.findall(r'https://[^\s<>"«]+', page.get('text', '')))
    for raw in candidates:
        try:
            url = canonical_url(urljoin(page['url'], raw))
            parts = urlsplit(url)
            if parts.scheme != 'https' or parts.query or url == page['url'] or len(url) > 500:
                continue
            if any(t and parts.netloc == t[0] and re.fullmatch(t[1], parts.path) for t in targets):
                yield url
        except (ValueError, article_fetch.ArticleError):
            continue


def related(source, article):
    def words(text):
        return set(re.findall(r'[^\W\d_]{5,}', text.casefold()))
    common = words(source) & words(article)
    return len(common) >= 2 or any(re.fullmatch('[a-z]{5,}', w) for w in common)


async def follow(pages, approved, now, busy, counts, register, outcomes=None):
    seen = {p.get('url') for p in pages.values()}
    outcomes = {} if outcomes is None else outcomes
    queue = [(ref, pages[ref], 0) for ref in approved if pages[ref]['metadata'].get('kind') == 'telegram']
    queue.sort(key=lambda entry: len(entry[1]['text']))
    deadline = asyncio.get_running_loop().time() + 45
    for ref, page, depth in queue:
        for url in dict.fromkeys(links(page)):
            remaining = deadline - asyncio.get_running_loop().time()
            if remaining <= 0 or busy() or counts['direct_attempts'] >= 8:
                return
            if url in seen:
                continue
            seen.add(url)
            record = dict(host=urlsplit(url).hostname, depth=depth+1, result='failed')
            outcomes.setdefault(ref, []).append(record)
            counts['direct_attempts'] += 1
            try:
                hit = await asyncio.wait_for(article_fetch.fetch_article(url, for_review=True, redirects=False), min(25, remaining))
                meta = hit['metadata']
                published = news_sources.parse_date(meta.get('published_at') or '')
                text = hit['summary']
                record['chars'] = len(text)
                canonical = canonical_url(urljoin(url, meta.get('canonical') or url))
                checks = {
                    'wrong_url': hit['resolved_url'] != url or canonical.rstrip('/') != url.rstrip('/'),
                    'bad_date': bool(meta.get('published_at')) and (not published or published > now),
                    'restricted': meta.get('restricted') or meta.get('conflict'),
                    'bad_text': not usable(text) or bool(risk_flags(text)),
                    'no_body': not meta.get('article_markup') and len(text) < 450,
                    'unrelated': not related(pages[ref]['text'], hit['title'] + ' ' + text),
                }
                failed = [k for k, v in checks.items() if v]
                if failed:
                    record['result'] = ','.join(failed)
                    counts['direct_rejected'] += 1
                    continue
                if not published or len(pages) >= 40:
                    # Enrich the parent without allocating another document slot.
                    record['result'] = 'linked_context' if not depth else 'skipped_secondary'
                    if not depth:
                        register(hit | dict(url=url, text=text, context_only=True), ref)
                        queue.append((ref, dict(metadata=meta, url=url), 1))
                        break
                    continue
                record['result'] = 'retrieved'
                register(hit | dict(url=url, text=text, direct=True), ref)
                if not depth:
                    queue.append((ref, dict(metadata=meta, url=url), 1))
                break
            except (article_fetch.ArticleError, aiohttp.ClientError, ValueError, OSError, KeyError, TypeError):
                counts['direct_failed'] += 1


def usable(text):
    flat = ' '.join(text.split())
    return (200 <= len(flat) <= 60000 and '�' not in flat
            and not re.search(r'(?i)access denied|please enable javascript|verify you are human|'
                              r'subscribe to (continue|read)|подписаться для чтения|(?:…|\.\.\.|читать далее|read more)$', flat))


def newsroom(page, rows, policies):
    """Known feed on its own host. Feed dates are already verified at ingestion."""
    from news_prototype.general_discovery import FEEDS
    from datetime import datetime
    if len(rows) != 1 or rows[0]['source_id'] in policies:
        return None
    row = rows[0]
    feed = FEEDS.get(row['source_id'])
    host = urlsplit(row['url']).hostname
    if not feed or urlsplit(feed[1]).hostname != host or not host:
        return None
    meta = page['metadata']
    if (page['url'] != page.get('resolved') or page['url'] != page.get('declared')
            or meta.get('restricted') or meta.get('conflict') or not usable(page['text'])
            or len(page['text']) < 450 or not related(row['title'], page['text'])):
        return None
    if meta.get('published_at'):
        date = news_sources.parse_date(meta['published_at'])
        if not date or date.date() != datetime.fromisoformat(row['published_at']).date():
            return None
    if not meta.get('article_markup') and (len(page['text']) < 800 or page['text'].count('\n') < 2):
        return None
    return host
