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
    for raw in meta.get('article_links', []):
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
    for ref, page, depth in queue:
        for url in dict.fromkeys(links(page)):
            if busy() or len(pages) >= 40 or counts['direct_attempts'] >= 8:
                return
            if url in seen:
                continue
            seen.add(url)
            record = dict(host=urlsplit(url).hostname, depth=depth+1, result='failed')
            outcomes.setdefault(ref, []).append(record)
            counts['direct_attempts'] += 1
            try:
                hit = await asyncio.wait_for(article_fetch.fetch_article(url, for_review=True, redirects=False), 6)
                meta = hit['metadata']
                published = news_sources.parse_date(meta.get('published_at') or '')
                text = hit['summary']
                if (not published or published > now or not meta.get('article_markup') or not meta.get('canonical')
                        or canonical_url(urljoin(url, meta['canonical'])) != url or hit['resolved_url'] != url
                        or not 200 <= len(text) <= 16000 or not related(pages[ref]['text'], hit['title'] + ' ' + text)):
                    record['result'] = 'metadata_or_relevance'
                    counts['direct_rejected'] += 1
                    continue
                record['result'] = 'retrieved'
                register(hit | dict(url=url, text=text, direct=True), ref)
                if not depth:
                    queue.append((ref, dict(metadata=meta, url=url), 1))
                break
            except (article_fetch.ArticleError, aiohttp.ClientError, ValueError, OSError, KeyError, TypeError):
                counts['direct_failed'] += 1
