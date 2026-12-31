"""Bounded HTTPS article extraction for a manually supplied news link.

No cookies, credentials, browser session, proxy, paywall bypass or subresources.
Each DNS answer is checked and the validated addresses are used for the actual
connection. Redirects are revalidated. Extracted text is untrusted source data.
"""
from __future__ import annotations

import json
import ipaddress
import re
import socket
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit, urlunsplit
from news_prototype import editorial_diagnostics as diagnostics
import aiohttp
from aiohttp.helpers import is_ip_address

MAX_BYTES = 1_500_000
MAX_REDIRECTS = 3
MAX_TEXT = 6000


class ArticleError(Exception):
    pass


def validate_url(url: str) -> str:
    if not isinstance(url, str) or not url or len(url) > 2048 or any(ord(c) < 33 or ord(c) == 127 for c in url) or '\\' in url:
        raise ArticleError('Неверный адрес')
    try:
        parts = urlsplit(url)
        if parts.scheme.lower() != 'https' or parts.username is not None or parts.password is not None or not parts.hostname or parts.port not in (None, 443):
            raise ValueError
        host = parts.hostname.rstrip('.').encode('idna').decode('ascii').lower()
        if len(host) > 253 or '.' not in host or host.endswith(('.local', '.localhost', '.internal')):
            raise ValueError
        if not all(re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in host.split('.')):
            raise ValueError
        # aiohttp treats abbreviated or zero-padded numeric hosts as IPs and
        # bypasses the resolver, even when ipaddress rejects their syntax.
        if is_ip_address(host):
            raise ValueError
        try:
            ipaddress.ip_address(host)
        except ValueError:
            pass
        else:
            raise ValueError
        return urlunsplit(('https', host, parts.path or '/', parts.query, ''))
    except (UnicodeError, ValueError):
        raise ArticleError('Неверный адрес') from None


def is_public_ip(value: str) -> bool:
    try:
        address = ipaddress.ip_address(value)
        if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
            address = address.ipv4_mapped
        return address.is_global and not (address.is_multicast or address.is_reserved or address.is_unspecified)
    except ValueError:
        return False


class PublicResolver(aiohttp.abc.AbstractResolver):
    def __init__(self):
        self.delegate = aiohttp.resolver.DefaultResolver()

    async def resolve(self, host, port=0, family=socket.AF_UNSPEC):
        answers = await self.delegate.resolve(host, port, family)
        if not answers or any(not is_public_ip(item.get('host', '')) for item in answers):
            raise OSError('DNS не прошёл проверку')
        return answers

    async def close(self):
        await self.delegate.close()


_HIDDEN_TAGS = frozenset((
    'script', 'style', 'nav', 'footer', 'header', 'aside', 'form', 'noscript',
    'template', 'svg', 'button',
))
_TICKER_BADGE_RE = re.compile(
    r'^[A-Z0-9]{2,12}(?:\s*\$[\d,.]+|\s*[+−-]\s*[\d,.]+%)+(?:\s*\$[\d,.]+)*$'
)


class ArticleParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.hidden = 0
        self.in_article = 0
        self.in_title = 0
        self.in_para = 0
        self.in_ticker_link = 0
        self.buffer = []
        self.ticker_buffer = []
        self.title = []
        self.paragraphs = []
        self.article_paragraphs = []
        self.meta = {}
        self.links = []
        self.structured = []
        self.capture = False

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        attrs = dict(attrs)
        if tag == 'script' and not self.hidden:
            self.capture = attrs.get('type') == 'application/ld+json'
        if tag in _HIDDEN_TAGS:
            self.hidden += 1
        if self.hidden:
            return
        if self.in_para:
            if tag == 'br':
                (self.ticker_buffer if self.in_ticker_link else self.buffer).append(' ')
                return
            if tag == 'a':
                if self.in_article and attrs.get('href') and len(self.links) < 16:
                    self.links.append(attrs['href'][:2048])
                if self.in_ticker_link:
                    self.in_ticker_link += 1
                elif '/price-indexes/' in (attrs.get('href') or '').lower():
                    self.in_ticker_link = 1
                    self.ticker_buffer = []
                return
        if tag == 'meta':
            name = (attrs.get('property') or attrs.get('name') or '').lower()
            if name in ('author', 'article:author', 'article:published_time', 'datepublished', 'og:url',
                        'og:title', 'og:description', 'description', 'og:image', 'og:image:url',
                        'og:image:secure_url', 'twitter:image', 'twitter:image:src') and attrs.get('content'):
                self.meta.setdefault(name, attrs['content'])
        elif tag == 'link' and 'canonical' in (attrs.get('rel') or '').lower().split() and attrs.get('href'):
            self.meta.setdefault('canonical', attrs['href'])
        elif tag == 'title':
            self.in_title += 1
        elif tag == 'article':
            self.in_article += 1
        elif tag == 'p':
            if self.in_para:
                self._flush_paragraph()
            self.in_para = 1
            self.buffer = []
            self.in_ticker_link = 0
            self.ticker_buffer = []

    def _flush_ticker_link(self):
        badge = re.sub(r'\s+', ' ', ''.join(self.ticker_buffer)).strip()
        if _TICKER_BADGE_RE.fullmatch(badge):
            self.buffer.append(' ')
        else:
            self.buffer.extend(self.ticker_buffer)
        self.ticker_buffer = []

    def _flush_paragraph(self):
        if self.in_ticker_link or self.ticker_buffer:
            self.in_ticker_link = 0
            self._flush_ticker_link()
        raw = re.sub(r'\s+', ' ', ''.join(self.buffer)).strip()
        value = re.sub(r'\s+([,.;:!?])', r'\1', raw)
        if len(value) >= 30:
            self.paragraphs.append(value)
            if self.in_article:
                self.article_paragraphs.append(value)
        self.buffer = []
        self.in_para = 0

    def handle_endtag(self, tag):
        if tag == 'script':
            self.capture = False
        tag = tag.lower()
        if tag in _HIDDEN_TAGS and self.hidden:
            self.hidden -= 1
            return
        if self.hidden:
            return
        if tag == 'a' and self.in_ticker_link:
            self.in_ticker_link -= 1
            if self.in_ticker_link == 0:
                self._flush_ticker_link()
            return
        if tag == 'title' and self.in_title:
            self.in_title -= 1
        elif tag == 'p' and self.in_para:
            self._flush_paragraph()
        elif tag == 'article' and self.in_article:
            if self.in_para:
                self._flush_paragraph()
            self.in_article -= 1

    def handle_data(self, data):
        if self.capture and len(self.structured) < 13:
            self.structured.append(data)
        if self.hidden:
            return
        if self.in_title:
            self.title.append(data)
        if self.in_para:
            (self.ticker_buffer if self.in_ticker_link else self.buffer).append(data)


def _single_article(blocks):
    """Ignore separate navigation markup, not ambiguous or broken article metadata."""
    if not 1 <= len(blocks) <= 12:
        return None
    found = []
    for block in blocks:
        try:
            record = json.loads(block)
        except (ValueError, RecursionError):
            return None
        nodes = record if isinstance(record, list) else [record]
        for node in nodes:
            if not isinstance(node, dict) or not isinstance(node.get('@graph', []), list):
                return None
            for item in [node, *node.get('@graph', [])]:
                if not isinstance(item, dict):
                    return None
                if item.get('@type') in ('Article', 'NewsArticle'):
                    found.append(item)
                elif 'articleBody' in item:
                    return None
    return found[0] if len(found) == 1 else None


def extract_article_info(data: bytes, charset: str | None = None, *, for_review=False, metadata=None) -> tuple[str, str, str | None]:
    if len(data) > MAX_BYTES:
        raise ArticleError('Страница слишком большая')
    try:
        text = data.decode(charset or 'utf-8', errors='replace')
    except (LookupError, TypeError):
        raise ArticleError('Неизвестная кодировка') from None
    parser = ArticleParser()
    try:
        parser.feed(text)
        if parser.in_para:
            parser._flush_paragraph()
    except (ValueError, RecursionError):
        raise ArticleError('Не удалось прочитать страницу') from None
    title = re.sub(r'\s+', ' ', parser.meta.get('og:title') or ''.join(parser.title)).strip()[:300]
    paragraphs = parser.article_paragraphs or parser.paragraphs
    unique = list(dict.fromkeys(paragraphs))
    body = '\n'.join(unique)
    if for_review:
        # Keep the end (often corrections or qualifications); do not certify completeness.
        if len(body) > 100_000:
            raise ArticleError('Текст слишком длинный для проверки')
    else:
        body = body[:MAX_TEXT]
    if len(body.strip()) < 80:
        raise ArticleError('Не найден достаточно полный текст страницы')
    image = next((parser.meta.get(key) for key in ('og:image:secure_url', 'og:image',
                  'og:image:url', 'twitter:image', 'twitter:image:src') if parser.meta.get(key)), None)
    if for_review and metadata is not None:
        # Publisher assertions, not independent proof of authorship or completeness.
        if parser.links:
            metadata['article_links'] = parser.links
        metadata["has_structured"] = bool(parser.structured)
        record = _single_article(parser.structured)
        if (record and record.get('isAccessibleForFree', True) is True and 'articleBody' not in record
                and isinstance(record.get('author'), dict) and isinstance(record['author'].get('name'), str)
                and all(isinstance(record.get(k), str) and record[k] for k in ('url', 'datePublished', 'headline'))):
            metadata['article_byline'] = dict(url=record['url'], author=record['author']['name'],
                                               date=record['datePublished'], title=record['headline'])
        if (record and record.get('isAccessibleForFree') is True and isinstance(record.get('author'), dict)
                and isinstance(record.get('articleBody'), str) and record['articleBody'].split() == body.split()):
            metadata['matched_article'] = dict(url=record.get('url'), author=record['author'].get('name'),
                                               date=record.get('datePublished'), title=record.get('headline'))
        metadata.update(author=(parser.meta.get('author') or parser.meta.get('article:author') or '')[:300],
                        published_at=(parser.meta.get('article:published_time') or parser.meta.get('datepublished') or '')[:100],
                        canonical=(parser.meta.get('canonical') or parser.meta.get('og:url') or '')[:2048],
                        article_markup=bool(parser.article_paragraphs))
        if record:
            if record.get('isAccessibleForFree') in (False, 'false', 'False'):
                metadata['restricted'] = True
            for key, field in [('published_at', 'datePublished'), ('canonical', 'url')]:
                if not metadata[key] and isinstance(record.get(field), str):
                    metadata[key] = record[field][:2048]
            if isinstance(record.get('url'), str) and record['url'].rstrip('/') != metadata['canonical'].rstrip('/'):
                metadata['conflict'] = True
    return title, body, image


def extract_article(data: bytes, charset: str | None = None) -> tuple[str, str]:
    title, body, _ = extract_article_info(data, charset)
    return title, body


async def fetch_article(url: str, *, for_review=False, redirects=True) -> dict:
    with diagnostics.request('article', url=url):
        return await _fetch_article(url, for_review=for_review, redirects=redirects)


async def _fetch_article(url: str, *, for_review=False, redirects=True) -> dict:
    current = validate_url(url)
    # Telegram's landing page is not the post itself. Only a validated public
    # post link is rewritten to the official HTML widget, then matched by ID.
    from news_prototype.telegram_post import (widget_for, single_widget_for, extract_post_info,
                                              extract_channel_name, GroupedPost)
    telegram = widget_for(current)
    grouped = None
    if telegram:
        # Build the fallback from the original link, before it is rewritten.
        grouped = single_widget_for(current)
        current, post = telegram
    resolver = PublicResolver()
    timeout = aiohttp.ClientTimeout(total=25, connect=8, sock_read=10)
    try:
        connector = aiohttp.TCPConnector(resolver=resolver, use_dns_cache=False)
        async with aiohttp.ClientSession(connector=connector, timeout=timeout, trust_env=False, auto_decompress=False,
                                         cookie_jar=aiohttp.DummyCookieJar(), headers={'User-Agent':'Expertbot-NewsTrial/1.0', 'Accept':'text/html,application/xhtml+xml',
                                                  'Accept-Encoding':'identity'}) as session:
            single_tried = False
            for hop in range(MAX_REDIRECTS + 1):
                async with session.get(current, allow_redirects=False) as response:
                    diagnostics.response(response.status)
                    if response.status in (301, 302, 303, 307, 308):
                        if telegram or not redirects:
                            # Never accept a different destination as this post.
                            raise ArticleError('Публичный пост недоступен')
                        location = response.headers.get('Location')
                        if not location or hop == MAX_REDIRECTS:
                            raise ArticleError('Слишком много перенаправлений')
                        current = validate_url(urljoin(current, location))
                        continue
                    if response.status != 200:
                        raise ArticleError('Страница недоступна')
                    if response.content_type not in ('text/html', 'application/xhtml+xml'):
                        raise ArticleError('Это не HTML-страница')
                    if response.headers.get('Content-Encoding', 'identity').lower() not in ('', 'identity'):
                        raise ArticleError('Неподдерживаемое сжатие страницы')
                    if response.content_length is not None and response.content_length > MAX_BYTES:
                        raise ArticleError('Страница слишком большая')
                    data = bytearray()
                    async for chunk in response.content.iter_chunked(16384):
                        data.extend(chunk)
                        if len(data) > MAX_BYTES:
                            raise ArticleError('Страница слишком большая')
                    diagnostics.inspect_body(data)
                    metadata = {}
                    video_status = channel_name = None
                    if telegram:
                        try:
                            links = []
                            title, body, media = extract_post_info(bytes(data), post, response.charset, links=links)
                            if for_review and links:
                                metadata['article_links'] = links
                        except ArticleError as exc:
                            # A grouped post (video or photo album) is rendered
                            # as one card owned by the album's first item, so
                            # this post's own text is absent from that HTML.
                            # Telegram's own "single message" mode shows it, so
                            # retry there exactly once before giving up.
                            if grouped and not single_tried:
                                single_tried = True
                                current = grouped[0]
                                continue
                            if isinstance(exc, GroupedPost):
                                raise GroupedPost(exc.args[0]) from None
                            raise
                        channel_name = extract_channel_name(bytes(data), post, response.charset)
                        # Inspect only the exact same widget; never persist a
                        # signed CDN URL or download video during source review.
                        from news_prototype import telegram_public_source
                        try:
                            candidate = telegram_public_source.parse_widget(current, bytes(data))
                            if candidate.caption_complete and candidate.caption == body:
                                video_status = candidate.video_status
                                if for_review:
                                    from news_prototype.owner_discovery import ChannelParser
                                    channel = post.split('/')[0]
                                    parser = ChannelParser(channel)
                                    parser.feed(bytes(data).decode('utf-8', errors='replace'))
                                    matches = [p for p in parser.posts if p['post'].lower() == post.lower()]
                                    if len(matches) == 1 and matches[0]['date']:
                                        metadata.update(kind='telegram', author=channel, published_at=matches[0]['date'],
                                                        canonical='https://t.me/' + post, article_markup=True)
                        except (telegram_public_source.SourceError, ValueError):
                            pass
                    else:
                        title, body, image = extract_article_info(bytes(data), response.charset,
                                                                 for_review=for_review, metadata=metadata)
                        media = None
                        if image:
                            try:
                                media = {'url': validate_url(urljoin(current, image)), 'kind': 'article_image'}
                            except (ArticleError, ValueError):
                                pass
                    if for_review and telegram and len(body) >= MAX_TEXT:
                        raise ArticleError('Возможен обрыв текста Telegram')
                    result = {'title': title, 'summary': body, 'resolved_url': current}
                    if for_review:
                        result['metadata'] = metadata
                    if media:
                        result['media'] = media
                    if video_status is not None:
                        result['telegram_video_status'] = video_status
                    if channel_name:
                        result['telegram_channel_name'] = channel_name
                    return result
        raise ArticleError('Не удалось прочитать страницу')
    except ArticleError:
        raise
    except (aiohttp.ClientError, TimeoutError, OSError, ValueError):
        raise ArticleError('Не удалось безопасно получить страницу') from None
    finally:
        await resolver.close()
