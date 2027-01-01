"""Standalone InstaBox jobs and read-only preview exchange. No Telegram or MongoDB."""
import argparse
import asyncio
from contextlib import contextmanager
from datetime import date, datetime, timezone
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import tempfile
from urllib.parse import urljoin, urlsplit
from zoneinfo import ZoneInfo

from news_prototype import editorial_diagnostics as diagnostics, editorial_channel
import aiohttp
from aiohttp import web

from key_rotation import Rotation, split_keys
from news_prototype import article_fetch, editorial_preview, editorial_store, general_collection, news_sources
from news_prototype.owner_discovery import canonical_url
from news_prototype import general_sources, editorial_selection, editorial_intake, editorial_links

from news_prototype import editorial_scout, editorial_comments, editorial_reserve, editorial_meeting
from news_prototype.editorial_bridge import (packet, _validate_packet, read_tone, preview_app, panel_diagnostics,
    panel_paper, panel_tone, read_preview, write_json)


@contextmanager
def exclusive(path, *, reserve_bytes):
    """One process per local store. Only the CLI uses this Linux lock."""
    import fcntl
    if reserve_bytes <= 0 or shutil.disk_usage(path.parent).free < reserve_bytes:
        raise RuntimeError('Недостаточно свободного места для работы студии')
    with path.with_name(path.name + '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


async def _github_json(session, path):
    async with session.get('https://api.github.com/repos/' + path, allow_redirects=False) as response:
        diagnostics.response(response.status)
        if response.status != 200:
            raise ValueError('Недоступны данные GitHub')
        data = bytearray()
        async for chunk in response.content.iter_chunked(16384):
            data.extend(chunk)
            if len(data) > 256_000:
                raise ValueError('Слишком большой ответ GitHub')
        result = json.loads(data)
        if not isinstance(result, dict):
            raise ValueError('Неверные метаданные GitHub')
        return result


def project_files(tree):
    # Root listing only: evidence of project contents, never proof that software works.
    if tree.get('truncated') or not isinstance(tree.get('tree'),list):
        return False
    for entry in tree['tree']:
        if not isinstance(entry,dict):
            continue
        name = str(entry.get('path','')).lower()
        if not name or name.startswith(('.', 'readme', 'license', 'changelog', 'contributing')):
            continue
        if entry.get('type')=='tree' and name not in ('assets','images','screenshots','badges'):
            return True
        if entry.get('type')=='blob' and re.search(r'\.(py|js|tsx?|jsx|rs|go|cpp|cc|c|cs|java|kt|rb|sh|ps1|php|swift|html|vue|dart|lua|ipynb|zig|ex|sql|scala|r|jl|svelte|mjs|bat|h|hpp)$',name):
            return True
    return False


async def project_document(row, *, lead=False):
    """Verify the exact public project and README. Inspect filenames only, never download binaries or run code."""
    import base64
    from news_prototype.general_discovery import _new_projects
    repo = row['url'].removeprefix('https://github.com/')
    if not general_sources.valid_repository(repo) or row['url'] != 'https://github.com/' + repo:
        raise ValueError('Неверный проект')
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=12), trust_env=False,
                                     cookie_jar=aiohttp.DummyCookieJar()) as session:
        info = await _github_json(session, repo)
        created = datetime.fromisoformat(row['published_at'])
        if lead:
            created = datetime.fromisoformat(info['created_at'].replace('Z', '+00:00'))
        items = _new_projects(json.dumps({'items': [info]}), created, created)
        if (not items or any(items[0][k] != row[k] for k in (('url',) if lead else ('title', 'summary', 'url')))
                or info.get('html_url', '').lower() != row['url']
                or info['owner']['login'].lower() != repo.split('/')[0]):
            raise ValueError('Изменились данные проекта')
        if lead:
            row = dict(row) | {k: items[0][k] for k in ('title', 'summary')}
        readme = await _github_json(session, repo + '/readme')
        tree = await _github_json(session, repo + '/git/trees/HEAD')
        if not project_files(tree):
            raise ValueError('Нет материалов проекта помимо оформления')
    if readme['type'] != 'file' or readme['encoding'] != 'base64':
        raise ValueError('Недоступен README')
    data = base64.b64decode(''.join(readme['content'].split()), validate=True)
    text = data.decode('utf-8').strip()
    if len(data) != readme['size'] or not 200 <= len(text) <= 95000 or '\x00' in text:
        raise ValueError('Неполный README')
    license_id = (info.get('license') or {}).get('spdx_id')
    body = f"{row['title']}\n{row['summary']}\n"
    if license_id and license_id != 'NOASSERTION':
        body += f'GitHub SPDX: {license_id}\n'
    page = dict(row, text=body + text, resolved=row['url'], declared=row['url'], flags=[],
                metadata=dict(kind='github', author=info['owner']['login'], readme_sha=readme['sha'], article_links=[info['homepage']] if info.get('homepage') else []))
    if lead:
        page['metadata']['discovered'] = True
    # Only explicit images hosted on GitHub, not arbitrary README tracking URLs.
    for target in re.findall(r'!\[[^\]\n]{0,120}\]\((https://[^\s)]{1,1500})', text):
        if target.lower().startswith(('https://raw.githubusercontent.com/' + repo.lower() + '/',
                                      'https://github.com/user-attachments/assets/')):
            page['media'] = dict(kind='article_image', url=target)
            break
    return page


async def prepare_sources(db, refs, *, fetch=None, busy=lambda: False):
    """Fetch only a bounded, explicit selection of stored URLs. Never approve evidence."""
    if not isinstance(refs, list) or not 1 <= len(refs) <= 40 or not all(isinstance(r, str) for r in refs):
        raise ValueError('Выберите 1–40 версий публикаций')
    fetch = fetch or article_fetch.fetch_article
    result = {}
    for ref in dict.fromkeys(refs):
        if busy():
            raise RuntimeError('Редакция приостановлена')
        row = db.execute('''SELECT url, published_at, title, summary FROM publications
                            WHERE revision=?''', (ref,)).fetchone()
        if not row:
            result[ref] = {'error': 'unknown_revision'}
            continue
        try:
            sources = {r[0] for r in db.execute('SELECT source_id FROM publication_sources WHERE revision=?', (ref,))}
            if _project_name(row['url']) and any(map(editorial_scout.project_source, sources)):
                with diagnostics.request('github', url=row['url']):
                    result[ref] = (await project_document(row) if 'github_new' in sources
                                   else await project_document(row, lead=True))
                result[ref]['digest'] = _digest(result[ref])
                continue
            page = await fetch(row['url'], for_review=True)
            meta = page.get('metadata', {})
            resolved = canonical_url(page['resolved_url'])
            if meta.get('kind') == 'telegram' and resolved in (row['url'] + '?embed=1',
                                                             row['url'] + '?embed=1&single=1'):
                resolved = row['url']
            declared = canonical_url(urljoin(resolved, meta.get('canonical') or resolved))
            published = news_sources.parse_date(meta.get('published_at') or '')
            flags = []
            if declared != row['url'] or resolved != row['url']:
                flags.append('check_origin')
            if not published or published != datetime.fromisoformat(row['published_at']):
                flags.append('check_date')
            if not meta.get('author'):
                flags.append('check_author')
            if not meta.get('article_markup'):
                flags.append('check_extraction')
            text = page['summary']
            result[ref] = dict(row, text=text, resolved=resolved, declared=declared, metadata=meta,
                               media=page.get('media'), flags=flags)
            result[ref]['digest'] = _digest(result[ref])
        except (article_fetch.ArticleError, ValueError, OSError, aiohttp.ClientError, KeyError, TypeError, AttributeError):
            result[ref] = {'error': 'unavailable'}
    return result


def _project_name(url):
    name = url.removeprefix('https://github.com/')
    if url.startswith('https://github.com/') and general_sources.valid_repository(name):
        return name.lower()
    return None


def _matches_project(url, text):
    """A namesake alone is insufficient. This filter does not establish independence."""
    repo = _project_name(url)
    if not repo:
        return True
    return all(re.search(r'(?<![\w-])' + re.escape(part) + r'(?![\w-])', text, re.I)
               for part in repo.split('/'))


def channel_memory(root):
    import sqlite3
    from contextlib import closing
    path = root / 'channel-delivery.db'
    if not path.is_file():
        return set(), []
    with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if 'posts' not in tables:
            return set(), []
        blocked = {r[0] for r in db.execute("SELECT event FROM posts WHERE status != 'rejected'")}
        history = []
        if 'headlines' in tables:
            history = [dict(r) for r in db.execute("""SELECT h.* FROM headlines h JOIN posts USING(event)
                WHERE status='sent' ORDER BY message DESC LIMIT 500""")]
        return blocked, history


def trial_publishers(root):
    """Optional stricter rules for individual sources, not an admission list."""
    path = root / 'publishers.json'
    return _load(path) if path.exists() else {}


def _structured_byline(rule):
    return (rule.get('structured_byline') is True and rule.get('primary') is False
            and 'author' not in rule and 'authors' not in rule)


def local_evidence(db, groups, pages, now, policies, previous):
    """Plan secondary reads, never trust a headline. Reuse intact same-event search hits."""
    from datetime import timedelta
    from collections import Counter
    counts = Counter()
    cutoff = now - timedelta(hours=24)
    rows = db.execute('''SELECT p.revision, p.url, p.title, p.summary, ps.source_id
        FROM publications p JOIN publication_sources ps USING(revision)
        WHERE p.published_at BETWEEN ? AND ? AND ps.source_id != 'extra_search'
        ORDER BY p.published_at DESC, p.revision LIMIT 2000''',
        (cutoff.isoformat(timespec='microseconds'), now.isoformat(timespec='microseconds'))).fetchall()
    pending = {}
    for ref, page in list(pages.items()):
        saved = previous.get(ref, {})
        if page.get('error') != 'unavailable' or saved.get('flags') != [] or saved.get('digest') != _digest(saved):
            continue
        published = news_sources.parse_date(saved.get('published_at', ''))
        if published and cutoff <= published <= now and db.execute(
                'SELECT 1 FROM publications WHERE revision=? AND url=? AND published_at=?',
                (ref, saved['url'], saved['published_at'])).fetchone():
            pages[ref] = saved
            counts['recovered_revision'] += 1
    for group in groups:
        refs = {r['revision'] for r in group['reports'] if pages.get(r['revision'], {}).get('url')}
        if not refs:
            continue
        for ref, page in previous.items():
            if len(pages) >= 40 or ref in pages or page.get('flags') != ['verify_search_hit']:
                continue
            if not refs.intersection(page.get('related', [])) or page.get('digest') != _digest(page):
                continue
            published = news_sources.parse_date(page.get('published_at', ''))
            if not published or not cutoff <= published <= now:
                continue
            if not all(_matches_project(pages[r]['url'], page['text']) for r in refs):
                continue
            if not db.execute('SELECT 1 FROM publications WHERE revision=? AND url=? AND published_at=?',
                              (ref, page['url'], page['published_at'])).fetchone():
                continue
            pages[ref] = page
            counts['reused'] += 1
        # At most one additional registry read per event, before optional web and history.
        hosts = {urlsplit(pages[r]['url']).hostname for r in refs}
        for row in rows:
            ref = row['revision']
            project = _project_name(row['url']) if editorial_scout.project_source(row['source_id']) else None
            if ref in pages or ref in pending:
                continue
            if urlsplit(row['url']).hostname in hosts or len(pending) >= min(8, 40 - len(pages)):
                continue
            text = (row['title'] + ' ' + row['summary']).casefold()
            for r in sorted(refs):
                src = pages[r]
                if row['url'] in src.get('text', '').split():
                    matches = True
                elif project:
                    # A newsroom may have been selected before the original repository.
                    matches = bool(re.search(r'(?<![\w./-])(?:https://github\.com/)?' + re.escape(project)
                                             + r'(?![\w-]|\.\w)',
                                             src.get('text', ''), re.I))
                elif _project_name(src['url']):
                    matches = _matches_project(src['url'], text)
                else:
                    matches = len(src.get('title', '')) >= 30 and src['title'].casefold() == row['title'].casefold()
                if matches:
                    pending[ref] = sorted(refs)
                    break
            if ref in pending:
                break
    return dict(list(pending.items())[:40 - len(pages)]), counts


def search_hosts(policies):
    candidates = {}
    for key, rule in policies.items():
        host = rule.get('host')
        if (key != 'extra_search' and rule.get('allow_search') is True and rule.get('primary') is False
                and isinstance(host, str) and re.fullmatch(r'[a-z0-9-]+(?:\.[a-z0-9-]+)+', host)):
            candidates.setdefault(host, []).append(rule)
    return sorted(host for host, rules in candidates.items() if len(rules) == 1
                  and (_authors(rules[0]) or _structured_byline(rules[0])))


SEARCH_HINTS = {'release': 'release notes', 'study': 'research DOI', 'test': 'independent review',
                'origin': 'original source', 'date': 'release date'}


def needs_search(db, groups, pages, policies, counts):
    """Optional enrichment, not an admission requirement. Never send arbitrary model text."""
    docs = reviewed_documents(pages, automatic_decisions(db, pages, policies))
    extras = linked_dossiers(groups, pages, docs)
    remaining = []
    for group in groups:
        refs = [r['revision'] for r in group['reports'] if r['revision'] in docs]
        if not refs:
            counts['missing_documents'] += 1
            continue
        subset = extras.get(refs[0], {r: docs[r] for r in refs})
        requested = any(tag.startswith('web:') and tag[4:] in SEARCH_HINTS
                        for row in group['reports'] for tag in row.get('tags', []))
        thin = (pages[refs[0]].get('metadata', {}).get('kind') == 'telegram'
                and len(docs[refs[0]]['text']) < 450)
        if len(subset) == 1 and (requested or thin or (group['topic'] == 'science' and not docs[refs[0]].get('linked_url')) or
                                  any(r.get('missing') for r in group['reports'])):
            remaining.append(group | {'reports': [r for r in group['reports'] if r['revision'] in docs]})
        else:
            counts['source_sufficient'] += 1
    return remaining


def search_plan(db, groups, pages, count, *, hosts=None):
    """Use only public stored headlines, never keys, private prompts or full texts."""
    if type(count) is not int or not 0 <= count <= 10:
        raise ValueError('Нужен предел от 0 до 10')
    # Spend a small budget across sections before searching a second story in one.
    plan, counts, ranked = {}, {}, []
    for group in groups:
        topic = group.get('topic')
        refs = [r['revision'] for r in group['reports']]
        if not refs or not all(r in pages and 'error' not in pages[r] for r in refs):
            continue
        row = db.execute('SELECT title, url FROM publications WHERE revision=?', (refs[0],)).fetchone()
        if not row:
            continue
        query = row['title']
        if '://' in query:
            if pages[refs[0]].get('metadata', {}).get('kind') != 'telegram':
                continue
            # Failed direct read: search the public headline, never the embedded URL.
            query = query.split('://', 1)[0].rsplit(' ', 1)[0].strip()
            if len(query.split()) < 3:
                continue
        # Model may select literal public terms, not introduce new query content.
        proposed = group['reports'][0].get('search_query', '')
        terms = re.findall(r'\w[\w-]{2,39}', proposed)
        public = set(re.findall(r'[\w-]+', (query + ' ' + pages[refs[0]].get('text', '')).casefold()))
        if 2 <= len(terms) <= 7 and all(t.casefold() in public for t in terms):
            query = ' '.join(terms)
        elif len(query) > 100 and pages[refs[0]].get('metadata', {}).get('kind') == 'telegram':
            names = re.findall(r'\b[A-Za-z][A-Za-z0-9-]{3,}\b', query)
            if len(names) >= 2:
                query = ' '.join(dict.fromkeys(names[:7]))
        # Only a bounded vocabulary can leave the worker in addition to a public headline.
        purpose = next((t[4:].strip().lower() for r in group['reports'] for t in r.get('tags', [])
                        if t.startswith('web:')), '')
        repo = _project_name(row['url'])
        if repo:
            owner, project = repo.split('/')
            query = f'"{owner}" "{project}" GitHub'
        if purpose in SEARCH_HINTS:
            query = (query + ' ' + SEARCH_HINTS[purpose])[:300]
        if hosts:
            sites = ' OR '.join('site:' + host for host in hosts)
            if not sites:
                continue
            if len(query) + len(sites) + 3 <= 300:
                query += ' (' + sites + ')'
        ranked.append((counts.get(topic, 0), query, refs))
        counts[topic] = counts.get(topic, 0) + 1
    for _, query, refs in sorted(ranked, key=lambda entry: entry[0]):
        if query in plan or len(plan) < count:
            plan.setdefault(query, []).extend(refs)
    return plan


def linked_dossiers(groups, pages, documents):
    result = {}
    for group in groups:
        refs = {r['revision'] for r in group['reports']}
        refs.intersection_update(documents)
        if not refs:
            continue
        extra = {r for r in documents if any(
            _matches_project(pages[ref].get('url', ''), pages[r]['text'])
            for ref in refs.intersection(pages[r].get('related', [])))}
        if extra:
            for ref in refs:
                result[ref] = {r: documents[r] for r in refs | extra}
    return result


async def supplement(db, pages, queries, limits, now, busy, *, plan=None, search=None):
    """Explicit queries only. Register dated, resolved articles, never search snippets."""
    from handlers.search_api import SearchProviderError
    if not isinstance(queries, list) or len(queries) > 10:
        raise ValueError('Не более десяти запросов')
    seen = {page['url'] for page in pages.values() if 'url' in page}
    for query in queries:
        if busy() or len(pages) >= 40:
            break
        try:
            hits = await editorial_preview.discover_evidence(db, query, limits=limits, exclude=seen, search=search)
        except (SearchProviderError, aiohttp.ClientError, OSError, ValueError):
            break
        for hit in hits:
            if len(pages) >= 40:
                break
            related = (plan or {}).get(query, [])
            if related and not any(_matches_project(pages[ref].get('url', ''), hit['text']) for ref in related):
                diagnostics.search_hit(hit['resolved_url'], related, 'project_mismatch')
                continue
            register_hit(db, pages, now, hit, related, seen)


def attach_article(db, pages, now, hit, ref, seen, approved, policies):
    if not hit.get('context_only'):
        register_hit(db, pages, now, hit, [ref], seen)
        return
    page = pages[ref]
    if (page.get('linked_url') or approved[ref]['primary'] or
            any(rule.get('channel') == page['metadata']['author'] or
                rule.get('host') == urlsplit(hit['url']).hostname for rule in policies.values())):
        return
    page['linked_url'] = hit['url']
    page['metadata']['article_links'] = list(dict.fromkeys(
        editorial_links.outgoing(hit) + editorial_links.outgoing(page)))
    page['text'] += '\nСтатья издания по ссылке:\n' + hit['text']
    if hit.get('media'):
        page['media'] = hit['media']
    page['digest'] = _digest(page)


def register_hit(db, pages, now, hit, related, seen):
    meta = hit['metadata']
    url = hit['resolved_url']
    published = news_sources.parse_date(meta.get('published_at') or '')
    if not published or published > now or url in seen or not hit['title'].strip():
        diagnostics.search_hit(url, related, 'invalid_date' if not published or published > now
                               else 'duplicate' if url in seen else 'missing_title')
        return
    try:
        declared = canonical_url(urljoin(url, meta.get('canonical') or url))
    except (article_fetch.ArticleError, ValueError):
        diagnostics.search_hit(url, related, 'invalid_canonical')
        return
    diagnostics.search_hit(url, related, 'registered_unverified')
    seen.add(url)
    item = dict(source_id='extra_search', url=url, title=hit['title'], published_at=published.isoformat(),
                summary=hit['text'][:1200])
    try:
        ref = editorial_store.record_publication(db, item, observed_at=now)
    except (ValueError, article_fetch.ArticleError):
        return
    pages[ref] = dict(text=hit['text'], metadata=meta, url=url, resolved=url, declared=declared,
                      published_at=published.isoformat(timespec='microseconds'), flags=['verify_search_hit'],
                      requested=hit.get('url'))
    pages[ref]['related'] = related
    if hit.get('direct'):
        pages[ref]['direct'] = True
        if hit.get('media'):
            pages[ref]['media'] = hit['media']
    pages[ref]['digest'] = _digest(pages[ref])


def _digest(page):
    fields = {key: value for key, value in page.items() if key != 'digest'}
    return hashlib.sha256(json.dumps(fields, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def _authors(rule):
    names = rule.get('authors', [rule.get('author')])
    if ('authors' in rule and 'author' in rule or not isinstance(names, list)
            or not all(isinstance(name, str) and name.strip() and '*' not in name for name in names)):
        return ()
    return names


def automatic_decisions(db, pages, policies, *, reasons=None):
    """Accept attributable articles, not their claims. Only explicit provenance grants primary status."""
    approved = {}
    if reasons is None:
        reasons = {}
    for ref, page in pages.items():
        reasons[ref] = 'unavailable' if 'error' in page else 'extraction_flags'
        search = page.get('flags') == ['verify_search_hit']
        if not search and (not isinstance(page.get('flags'), list)
                           or set(page['flags']) - {'check_date', 'check_author', 'check_extraction'}):
            continue
        if page.get('digest') != _digest(page):
            reasons[ref] = 'digest_mismatch'
            continue
        rows = db.execute('SELECT p.*, ps.source_id FROM publications p JOIN publication_sources ps USING(revision) WHERE p.revision=?',
                          (ref,)).fetchall()
        if not rows or page.get('url') != rows[0]['url'] or page.get('published_at') != rows[0]['published_at']:
            reasons[ref] = 'origin_mismatch'
            continue
        if page['metadata'].get('restricted') or page['metadata'].get('conflict'):
            reasons[ref] = 'restricted_or_conflicting'
            continue
        if not search and not page['metadata'].get('kind'):
            resource = editorial_scout.resource(page, rows)
            if resource:
                approved[ref] = dict(digest=page['digest'], author=resource, primary=False, full_text=True,
                                     origin=page['url'], discovered=True)
                continue
            byline = editorial_scout.article_author(page, rows, policies)
            if byline:
                approved[ref] = dict(digest=page['digest'], author=byline, primary=False, full_text=True, origin=page['url'],
                                     original_date=page['metadata']['published_at'])
                continue
            host = editorial_intake.newsroom(page, rows, policies)
            if host:
                approved[ref] = dict(digest=page['digest'], author=host, primary=False, full_text=True, origin=page['url'])
                continue
        if not search and page['flags']:
            continue
        if page['metadata'].get('kind') == 'github':
            risk = editorial_intake.risk_flags(page['text'])
            if len(risk) >= 2:
                reasons[ref] = 'suspicious_distribution'
                continue
            repo = _project_name(page['url'])
            if (search or not repo or not any(editorial_scout.project_source(r['source_id']) for r in rows)
                    or page['metadata'].get('author', '').lower() != repo.split('/')[0]
                    or not page['metadata'].get('readme_sha') or len(page['text']) < 200):
                reasons[ref] = 'invalid_project'
                continue
            approved[ref] = dict(digest=page['digest'], author=page['metadata']['author'],
                                 primary=True, full_text=True, origin=page['url'])
            continue
        rules = [policies[r['source_id']] for r in rows if r['source_id'] != 'extra_search'
                 and r['source_id'] in policies]
        if search:
            reasons[ref] = 'unverified_search_article'
            # A verified newsroom may contribute secondary evidence only, never primary.
            if not page.get('metadata', {}).get('matched_article'):
                reasons[ref] = 'search_missing_metadata'
            if (not page.get('related') or page.get('requested') != page['url']
                    or not any(r['source_id'] == 'extra_search' for r in rows)):
                continue
            if (page.get('direct') and any(r in pages and not pages[r].get('error') for r in page['related'])
                    and not any(r.get('host') == urlsplit(page['url']).netloc for r in policies.values())
                    and page['url'] == page['resolved'] and page['declared'].rstrip('/') == page['url'].rstrip('/')
                    and editorial_intake.usable(page['text'])):
                approved[ref] = dict(digest=page['digest'], author=urlsplit(page['url']).hostname,
                                     primary=False, full_text=True, origin=page['url'])
                continue
            reasons[ref] = 'search_policy'
            rules = [rule for key, rule in policies.items() if key != 'extra_search'
                     and rule.get('host') == urlsplit(page['url']).netloc]
            if any(rule.get('allow_search') is not True or rule.get('primary') is not False for rule in rules):
                continue
        elif not any(r['source_id'] != 'extra_search' for r in rows):
            continue
        if len(rules) > 1:
            reasons[ref] = 'ambiguous_policy'
            continue
        if not rules:
            # Only an exact public channel post or a fully identified article, never a snippet.
            parts = urlsplit(page['url'])
            channel = parts.path.strip('/').split('/')[0]
            rules = [dict(primary=False, host=parts.netloc, channel=channel, structured_byline=True)]
        row, rule = rows[0], rules[0]
        url, meta = row['url'], page['metadata']
        author = meta.get('author', '')
        text = ' '.join(page['text'].split())
        if meta.get('kind') == 'telegram':
            reasons[ref] = 'channel_mismatch'
            if (not search and rule.get('channel') == author and rule.get('author', author) == author
                    and type(rule.get('primary')) is bool and url.startswith('https://t.me/' + author + '/')
                    and re.fullmatch(r'[A-Za-z0-9_]+/\d+', urlsplit(url).path.lstrip('/'))
                    and page['resolved'] == page['declared'] == url
                    and text.startswith(row['title']) and len(text) >= 80 and '�' not in text):
                approved[ref] = dict(digest=page['digest'], author=author, primary=rule['primary'],
                                     full_text=True, origin=url)
            continue
        signed = _structured_byline(rule)
        if (not isinstance(author, str) or not author.strip() or len(author) > 300
                or (not signed and author not in _authors(rule))):
            reasons[ref] = 'author_mismatch'
            continue
        reasons[ref] = 'origin_mismatch'
        if (type(rule.get('primary')) is not bool or not rule.get('host') or urlsplit(url).netloc != rule['host']
                or not url.startswith('https://') or not meta.get('canonical')
                or any(page[k] != url for k in ('url', 'resolved', 'declared'))
                or page['published_at'] != row['published_at'] or not meta.get('article_markup')):
            continue
        if len(text) < 200:
            reasons[ref] = 'short_text'
            continue
        if '�' in text or re.search(r'(?:…|\.\.\.|подписаться|читать далее|subscribe|read more)\s*$', text, re.I):
            reasons[ref] = 'possible_truncation'
            continue
        structured = meta.get('matched_article', {})
        if (not structured and signed and len(text) >= 450 and editorial_intake.related(row['title'], text)
                and meta.get('article_byline') == dict(url=url, author=author, title=row['title'], date=meta.get('published_at'))
                and news_sources.parse_date(meta.get('published_at') or '') == datetime.fromisoformat(row['published_at'])):
            approved[ref] = dict(digest=page['digest'], author=author, primary=False, full_text=True, origin=url)
            continue
        # A retrieved, attributed full article can be secondary without JSON-LD.
        # Never override conflicting structured data, manual rules or redirects.
        if (not search and not any(r['source_id'] in policies for r in rows)
                and signed and not meta.get('has_structured') and not structured
                and len(text) >= 450 and editorial_intake.related(row['title'], text)
                and news_sources.parse_date(meta.get('published_at') or '') == datetime.fromisoformat(row['published_at'])):
            approved[ref] = dict(digest=page['digest'], author=author, primary=False, full_text=True, origin=url)
            continue
        if (search and not structured and not meta.get('has_structured') and signed
                and news_sources.parse_date(meta.get('published_at') or '') == datetime.fromisoformat(row['published_at'])
                and any(r in pages and not pages[r].get('error') for r in page['related'])):
            approved[ref] = dict(digest=page['digest'], author=author, primary=False, full_text=True, origin=url)
            continue
        if signed and not structured and not (not search and text == row['summary'] and not meta.get('has_structured')):
            reasons[ref] = 'missing_structured_byline'
            continue
        if structured or search or meta.get('has_structured') or not (text == row['summary'] and len(text) < 1200):
            if structured != dict(url=url, author=author, title=row['title'], date=meta.get('published_at')):
                reasons[ref] = 'structured_mismatch'
                continue
        approved[ref] = dict(digest=page['digest'], author=author, primary=rule['primary'],
                             full_text=True, origin=url)
    for ref, decision in approved.items():
        if pages[ref].get('direct'):
            decision['mirrors'] = [other for other in pages[ref].get('related', []) if other in approved
                and pages[other]['metadata'].get('kind') == 'telegram'
                and pages[ref]['url'] in editorial_intake.links(pages[other])]
        reasons[ref] = 'primary' if decision['primary'] else 'secondary'
    return approved


def reviewed_documents(candidates, decisions):
    """Manual provenance decisions are separate from downloaded, untrusted content."""
    documents = {}
    for ref, decision in decisions.items():
        page = candidates[ref]
        text = page['text']
        if (decision.get('digest') != _digest(page)
                or decision.get('full_text') is not True or type(decision.get('primary')) is not bool):
            raise ValueError('Текст изменился или проверка не завершена')
        documents[ref] = dict(text=text, outgoing=editorial_links.outgoing(page), linked_url=page.get('linked_url'), url=page['url'], published_at=page['published_at'],
                              author=decision['author'], origin=decision['origin'],
                              full_text=True, primary=decision['primary'])
        if decision.get('mirrors'):
            documents[ref]['mirrors'] = decision['mirrors']
        if decision.get('original_date'):
            documents[ref]['original_date'] = decision['original_date']
        if decision.get('discovered') or page.get('metadata', {}).get('discovered'):
            documents[ref]['discovered'] = True
    return documents


def audit_registry(settings):
    registry = general_sources.editorial_sources(**settings)
    coverage = {topic: [] for topic in editorial_preview.SECTIONS}
    for row in registry:
        topic = row['topic_hint']
        topic = editorial_selection.ROUTES.get(topic, topic)
        if topic in coverage:
            coverage[topic].append(row['id'])
    return dict(total=len(registry), by_topic=coverage, missing=[t for t, ids in coverage.items() if not ids])


def check():
    """Offline readiness check; never open a production file."""
    import sqlite3
    import requests  # noqa: F401 - required by the optional model adapter
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        with editorial_store.open_store(root / 'check.db') as db:
            editorial_store.backup(db, root / 'snapshot.db')
        editorial_store.restore(root / 'snapshot.db', root / 'restore.db')
    return dict(sqlite=sqlite3.sqlite_version, timezone=ZoneInfo('Asia/Novosibirsk').key,
                fts5=True, backup_restore=True)


def _load(path):
    return json.loads(path.read_text(encoding='utf-8'))


KEY_FIELDS = ('OPENROUTER_KEYS', 'GROQ_KEYS', 'GEMINI_KEYS', 'TAVILY_API_KEY')


def _parse_keys(name, value):
    if name not in KEY_FIELDS or not isinstance(value, str):
        raise ValueError('Неизвестная настройка ключей')
    keys = list(dict.fromkeys(split_keys(value)))
    if (not keys or (name == 'TAVILY_API_KEY' and len(keys) != 1)
            or any(not re.fullmatch(r'[A-Za-z0-9._~-]+', key) for key in keys)):
        raise ValueError('Вставьте только значение переменной, без имени и кавычек')
    return keys


def key_settings(directory, *, edit=False):
    """Read only the dedicated private file. Never source shell commands or dotenv."""
    import getpass
    import stat
    import warnings
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError('Каталог конфигурации должен принадлежать вам и иметь права 0700')
    path = directory / 'editorial.json'
    with exclusive(path, reserve_bytes=1):
        settings = {}
        if path.is_symlink():
            raise ValueError('Ссылка вместо файла конфигурации')
        if path.exists():
            info = path.lstat()
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                    or stat.S_IMODE(info.st_mode) != 0o600):
                raise ValueError('Проверьте владельца и права 0600 файла конфигурации')
            saved = _load(path)
            if not isinstance(saved, dict):
                raise ValueError('Неверная конфигурация')
            settings = {name: _parse_keys(name, value) for name, value in saved.items()}
        if edit:
            print('Локальное сохранение 0600. Значения через запятую. Enter — оставить, минус — удалить.')
            print('Для saved нужен OPENROUTER_KEYS. Дополнительные сервисы — только в multi.')
            with warnings.catch_warnings():
                warnings.simplefilter('error', getpass.GetPassWarning)
                for name in KEY_FIELDS:
                    value = getpass.getpass(f'{name} ({len(settings.get(name, []))}): ').strip()
                    if value == '-':
                        settings.pop(name, None)
                    elif value:
                        settings[name] = _parse_keys(name, value)
            write_json(path, {name: ','.join(keys) for name, keys in settings.items()})
    return settings


def _secret(path):
    if path.stat().st_mode & 0o077:
        raise ValueError('Файл ключа должен быть доступен только владельцу')
    return path.read_text().strip()


def _limits(value):
    if value is editorial_store.PROVIDER_LIMITS:
        return value
    return {int(k): v for k, v in value.items()}


def run_job(action, root, config, *, network=False, model_key=None, trial_key=None, meter=None, direct=None, search=None, meeting_keys=None):
    """Paths and limits are local operator settings, never provided by HTTP."""
    path = root / 'editorial.db'
    def paused():
        return (root / 'PAUSE').exists() or os.getloadavg()[0] >= config.get('max_load', float('inf'))

    if paused():
        raise RuntimeError('Редакция приостановлена')
    if action in ('collect', 'prepare', 'shortlist', 'preview') and not network:
        raise ValueError('Сеть выключена')
    cap = config['max_bytes']
    reserve = config['reserve_bytes']
    if type(cap) is not int or cap <= 0 or type(reserve) is not int or reserve <= 0:
        raise ValueError('Нужны лимит и свободный запас диска')
    with exclusive(path, reserve_bytes=reserve):
        now = datetime.now(timezone.utc)
        available = shutil.disk_usage(root).free - reserve
        cap = min(cap, (path.stat().st_size if path.exists() else 0) + available)
        if cap < 4096:
            raise RuntimeError('Недостаточно места для SQLite')
        if action == 'collect':
            settings = config['registry']
            if set(settings) - {'sources', 'google_queries', 'github_repos', 'github_new', 'sensei', 'hacker_news'}:
                raise ValueError('Неизвестная настройка источников')
            async def guarded_fetch(session, url):
                from news_prototype.owner_discovery import _fetch
                if paused():
                    raise RuntimeError('Редакция приостановлена')
                return await _fetch(session, url)
            return asyncio.run(general_collection.collect_editorial(path, max_bytes=cap, now=now,
                                                                   fetch=guarded_fetch, scout=config.get('scout'), **settings))
        if action == 'preview':
            (root / 'preview.json').unlink(missing_ok=True)
            (root / 'evidence.json').unlink(missing_ok=True)
        if not path.is_file():
            raise FileNotFoundError('Нет базы редакции')
        with editorial_store.open_store(path, max_bytes=cap) as db:
            if action == 'status':
                usage = [dict(r) for r in db.execute(
                    'SELECT scope, count(*) calls, sum(units) units FROM quota_reservations WHERE at>=? GROUP BY scope',
                    (int(now.timestamp()) - 86400,))]
                return dict(editorial_store.storage_bytes(db), usage_24h=usage, publications=db.execute(
                    'SELECT count(*) FROM publications').fetchone()[0])
            if action == 'prepare':
                refs = config.get('revisions')
                if refs is None:
                    refs = list(dict.fromkeys(r['revision'] for group in _load(root / 'selection.json')
                                               for r in group['reports']))
                pages = asyncio.run(prepare_sources(db, refs, busy=paused))
                plan, local, outcomes = {}, {}, {}
                if config.get('search_events'):
                    groups = _load(root / 'selection.json')
                    hosts = None
                    if config.get('automatic_review') is True:
                        previous = root / 'previous-sources.json'
                        pending, local = local_evidence(db, groups, pages, now, config.get('publishers', {}),
                                                       _load(previous) if previous.is_file() else {})
                        if pending:
                            additions = asyncio.run(prepare_sources(db, list(pending), busy=paused))
                            for ref, page in additions.items():
                                if 'error' not in page:
                                    page['related'] = pending[ref]
                                    page['digest'] = _digest(page)
                                    pages[ref] = page
                                    local['from_registry'] += 1
                        policies = config.get('publishers', {})
                        approved = automatic_decisions(db, pages, policies)
                        seen = {p.get('url') for p in pages.values()}
                        def register(hit, ref):
                            attach_article(db, pages, now, hit, ref, seen, approved, policies)
                        asyncio.run(editorial_intake.follow(pages, approved, now, paused, local, register, outcomes))
                        local['direct_approved'] = sum(bool(pages[r].get('direct') or pages[r].get('linked_url'))
                            for r in automatic_decisions(db, pages, policies))
                        groups = needs_search(db, groups, pages, config.get('publishers', {}), local)
                        hosts = search_hosts(config.get('publishers', {}))
                    plan = search_plan(db, groups, pages, config['search_events'], hosts=hosts)
                    if 'channel' in config:
                        write_json(root / 'search-plan.json', dict(plan=plan, outcomes=outcomes))
                queries = list(dict.fromkeys([*plan, *config.get('queries', [])]))
                if queries:
                    limits = _limits(config.get('search_limits', {}))
                    asyncio.run(supplement(db, pages, queries, limits, now, paused, plan=plan, search=search))
                write_json(root / 'sources.json', pages)
                return {'total': len(pages), 'local': dict(local), 'errors': sum('error' in page for page in pages.values())}
            if action not in ('shortlist', 'preview') or (model_key is None and not trial_key and not direct) or not network:
                raise ValueError('Модель не подключена')
            limits = _limits(config['limits'])
            clients = {}
            for name, rotation in (direct or {}).items():
                gemini = editorial_preview.gemini_settings(config.get('gemini', {}))
                model_name = gemini['model'] if name == 'gemini' else editorial_preview.DIRECT[name]
                client = editorial_preview.FreeModel(db, key=rotation, model=model_name,
                    limits=limits, provider=name, confirmed=True, gemini=gemini)
                client.paused, client.meter = paused, meter
                clients[name] = client
                if name == 'groq':
                    clients['small'] = client
                    strong = editorial_preview.FreeModel(db, key=rotation, model='openai/gpt-oss-120b',
                        limits=limits, provider=name, confirmed=True)
                    strong.paused, strong.meter = paused, meter
                    clients[name] = strong
                if name == 'gemini':
                    flash = editorial_preview.FreeModel(db, key=rotation, model=editorial_preview.FLASH,
                        limits=limits, provider=name, confirmed=True, gemini=gemini | {'review_model': editorial_preview.FLASH})
                    flash.paused, flash.meter = paused, meter
                    clients['flash'] = flash
            if config.get('model'):
                pool = trial_key or Rotation(_parse_keys('OPENROUTER_KEYS', _secret(model_key)))
                history = [c for c in meter or [] if c.get('provider') == 'openrouter']
                model = editorial_preview.FreeModel(db, key=pool, model=config['model'], limits=limits)
                model.paused, model.meter = paused, meter
                if config.get('alternate_model'):
                    alternate = editorial_preview.FreeModel(db, key=pool,
                        model=config['alternate_model'], limits=limits)
                    alternate.paused, alternate.meter = paused, meter
                    model = editorial_preview.FreeRoutes(model, alternate)
                    if history and history[-1].get('model') == alternate.model:
                        model.routes.pop(0)
                clients['openrouter'] = model
            route = config.get('channel', {})
            model = editorial_preview.ProviderRoutes(clients, editor=route.get('editor', 0),
                writer=route.get('writer', int(config.get('gemini', {}).get('review_model') != 'lite'))) if direct else clients['openrouter']
            if action == 'shortlist':
                blocked = channel_memory(root)[0] if 'channel' in config else ()
                queue = root/'hourly.json'
                if 'channel' in config and queue.is_file():
                    current = _load(queue)
                    if current.get('automatic') and current.get('day') == config['day']:
                        blocked.update(s['item']['event'] for s in current['slots'])
                decisions = {}
                groups, stats = editorial_preview.select_groups(db, now=now, model=model, blocked=blocked, owner=config.get('owner'),
                    assessments=config['assessments'], batch_size=route.get('pack', 5), resilient='channel' in config, reserve=config['channel'] if 'scout' in config else None, decisions=decisions)
                if 'scout' in config:
                    write_json(root / 'desk.json', decisions)
                write_json(root / 'selection.json', groups)
                return dict(stats)
            day = date.fromisoformat(config['day'])
            slot, owner = config['slot'], config['owner']
            if type(owner) is not int or owner <= 0 or slot not in ('morning', 'evening'):
                raise ValueError('Неверный выпуск')
            pages = _load(root / 'sources.json')
            reasons = {}
            if config.get('automatic_review') is True:
                decisions = automatic_decisions(db, pages, config.get('publishers', {}), reasons=reasons)
            else:
                decisions = _load(root / 'decisions.json')
            docs = reviewed_documents(pages, decisions)
            scout = config.get('scout')
            if scout:
                editorial_scout.restore_posts(db, scout, docs, reasons)
                editorial_reserve.remember(db, reasons, now)
                threads = dict(docs)
                for ref in pages.keys() - docs.keys():
                    row = db.execute('SELECT url FROM publications WHERE revision=?', (ref,)).fetchone()
                    if row and row['url'] in scout.threads:
                        threads[ref] = dict(url=row['url'])
                discussion = asyncio.run(editorial_comments.enrich(threads, scout.threads, config['channel']['comments'], paused))
                write_json(root / 'discussion.json', dict(status=discussion, suggestions=editorial_comments.suggestions(threads), comments={
                    r: doc['discussion'] for r, doc in threads.items() if 'discussion' in doc}))
            extras = {}
            if config.get('search_events'):
                extras = linked_dossiers(_load(root / 'selection.json'), pages, docs)
            extras.update({ref: {key: docs[key] for key in keys} for ref, keys in config.get('dossiers', {}).items()})
            cache_path = root / 'review-cache.json'
            cache = _load(cache_path) if cache_path.is_file() else {}
            blocked, history = channel_memory(root) if 'channel' in config else ((), ())
            prepared = _load(root / 'selection.json') if scout else None
            folded = {}
            # Reader trial only. Never rewrite an active queue or change automatic refill.
            translation_stats = {}
            if prepared and meeting_keys is not None and 'gemini' in clients:
                memory = []
                queue = root/'hourly.json'
                if queue.is_file():
                    current = _load(queue)
                    if current.get('automatic') and current.get('day') == config['day']:
                        for slot_data in current['slots']:
                            item = slot_data['item']
                            blocks = item.get('rich_message',{}).get('blocks',[])
                            if blocks:
                                memory.append(dict(status='queued',headline=blocks[0]['text'][:180]))
                memory.extend(dict(status='sent',day=h['day'],headline=h['headline'][:180]) for h in history[:40])
                memory = [dict(h,id=i) for i,h in enumerate(memory,1)]
                prepared = [g for g in prepared if g['event_id'] not in blocked]
                planner = editorial_preview.FreeModel(db, key=meeting_keys, model=gemini['model'],
                    limits=limits, provider='gemini', confirmed=True, gemini=gemini)
                planner.paused, planner.meter = paused, meter
                from news_prototype import editorial_translation
                translations = root/'translations.json'
                try:
                    saved = _load(translations) if translations.is_file() else {}
                    if not isinstance(saved,dict) or not all(isinstance(v,str) for v in saved.values()):
                        saved = {}
                except (OSError,ValueError):
                    saved = {}
                copies = {}
                for group in prepared:
                    bundle = editorial_meeting.dossier(group,docs,extras)
                    if not editorial_preview.source_problem(db,group,bundle):
                        copies.update(bundle)
                translation_stats = editorial_translation.translate(copies.values(),planner,saved)
                try:
                    write_json(translations,dict(list(saved.items())[-300:]))
                except OSError:
                    translation_stats['translation_save_error'] = 1
                try:
                    prepared, extras, folded = editorial_meeting.meeting(db,prepared, docs, extras, memory,
                        planner, editorial_preview.editorial_rules(now), lambda g, d: editorial_preview.source_problem(db, g, d))
                except (ValueError, TypeError, KeyError, OSError):
                    # No partial plan on provider errors, conflicting groups or invalid indices.
                    reasons_meeting = 'fallback'
                else:
                    reasons_meeting = 'ok'
            else:
                reasons_meeting = 'off'
            result = editorial_preview.preview(db, owner, blocked=blocked, channel_history=history, day=day, slot=slot, now=now, model=model,
                prepared=prepared, ready_limit=config.get('ready_limit'),
                tone=read_tone(root), batch_size=route.get('pack', 5), reviews=config['reviews'], documents=docs, dossiers=extras, review_cache=cache)
            result['stats'].update(translation_stats)
            result['skipped'].update(folded)
            result['stats']['meeting_'+reasons_meeting] = 1
            if 'channel' in config:
                intake = _load(root / 'search-plan.json') if (root / 'search-plan.json').exists() else {}
                rows = []
                for group in _load(root / 'selection.json'):
                    key = group['event_id']
                    refs = {r['revision'] for r in group['reports']}
                    lead = group['reports'][0]
                    documents = []
                    for ref, page in pages.items():
                        if ref not in refs and not refs.intersection(page.get('related', [])):
                            continue
                        if docs.get(ref, {}).get('channel_report'):
                            page = dict(docs[ref], url=docs[ref]['origin'])
                        documents.append(dict(comments=len(docs.get(ref, {}).get('discussion', [])), host=urlsplit(page.get('url', '')).hostname,
                            chars=len(page.get('text', '')), links=len(page.get('metadata', {}).get('article_links', [])),
                            direct=bool(page.get('direct') or page.get('linked_url')), flags=page.get('flags', []),
                            risk=editorial_intake.risk_flags(page['text']) if page.get('metadata', {}).get('kind') == 'github' else [],
                            status=reasons.get(ref, 'unknown')))
                    rows.append(dict(title=db.execute('SELECT title FROM publications WHERE revision=?',
                        (lead['revision'],)).fetchone()[0], documents=documents, missing=lead.get('missing'),
                        direct_reads=[read for r in refs for read in intake.get('outcomes', {}).get(r, [])],
                        search_planned=any(refs.intersection(rs) for rs in intake.get('plan', {}).values()),
                        review=result['review_trace'].get(key), result=result['skipped'].get(key, ['included' if key in result['evidence'] else 'not_selected'])))
                write_json(root / 'intake.json', rows)
            write_json(root / 'evidence.json', result['evidence'])
            write_json(cache_path, dict(list(cache.items())[-40:]))
            if result['messages']:
                write_json(root / 'preview.json', packet(owner, day, slot, result['messages']))
            from collections import Counter
            channel = {}
            if result['posts'] and 'channel' in config:
                try:
                    channel = asyncio.run(editorial_channel.render(root, result['posts'], pages,
                        now.astimezone(ZoneInfo('Asia/Novosibirsk')), config['channel'], paused))
                except (OSError, ValueError, KeyError):
                    channel = {'error': 'layout_failed'}
            return {'comments': sum(len(doc.get('discussion', [])) for doc in docs.values()), 'writers': [p['writer'] for p in result['posts']], 'channel': channel, 'documents': dict(Counter(reasons.values())), 'coverage': result['coverage'], 'approved_documents': len(docs), 'stats': result['stats'], 'skipped': result['skipped'], 'parts': len(result['messages'])}


class WriterRotation(Rotation):
    """Resume the journalist's round robin independently of selection, even after a restart."""
    def __init__(self, root, keys):
        super().__init__(keys)
        self.cursor = root.parent / 'writer-position.json'
        try:
            number = json.loads(self.cursor.read_text())
        except (FileNotFoundError, ValueError):
            return
        if type(number) is int and number >= 0:
            self._position = number % len(keys) if keys else 0

    def take_numbered(self, keys=None, *, eligible=None):
        number, key = super().take_numbered(keys, eligible=eligible)
        if number is not None:
            write_json(self.cursor, number)
        return number, key


def trial(root, *, key='', model=None, confirmed=None, ready_limit=None):
    """One isolated diagnostic. No credentials on disk or shared bot configuration."""
    from collections import Counter
    import time
    if confirmed:
        if not confirmed.get('gemini'):
            raise ValueError('Для multi нужны ключи Gemini; резерв вне пары отключён')
        key, model = '', None
        confirmed = {k: v for k, v in confirmed.items() if k in ('gemini', 'tavily')}
    started = time.monotonic()
    now = datetime.now(ZoneInfo('Asia/Novosibirsk'))
    channel = editorial_channel.settings(root)
    watch = root / 'watch.json'
    registry = editorial_scout.registry(channel, _load(watch) if watch.is_file() else None)
    settings = dict(registry=registry, channel=channel, scout=editorial_scout.Scout(), ready_limit=ready_limit,
                    owner=1, day=now.date().isoformat(), slot='morning' if now.hour < 18 else 'evening',
                    max_bytes=256 * 1024**2, reserve_bytes=4 * 1024**3, max_load=2,
                    model=model, limits=editorial_store.PROVIDER_LIMITS,
                    assessments=channel['batches'], reviews=channel['reviews'], search_events=3, search_limits=editorial_store.PROVIDER_LIMITS,
                    publishers={}, automatic_review=True)
    path = root / 'gemini.json'
    settings['gemini'] = editorial_preview.gemini_settings(_load(path) if path.exists() else {})
    report = {'started': now.isoformat(), 'model_calls': [], 'result': 'interrupted',
              'gemini_settings': settings['gemini']}
    pool = Rotation(_parse_keys('OPENROUTER_KEYS', key)) if key else None
    confirmed = confirmed or {}
    direct = {name: Rotation(confirmed[name]) for name in editorial_preview.DIRECT if confirmed.get(name)}
    search = dict(key=confirmed.get('tavily', [None])[0], tavily=0, firecrawl=0, paused=False)
    writer = WriterRotation(root, confirmed['gemini']) if confirmed.get('gemini') else None
    stage = 'check'
    trace, feeds, documents, events = [], {}, [], []
    with exclusive(root / 'trial', reserve_bytes=settings['reserve_bytes']), diagnostics.capture(trace):
        marker = root / 'trial.json'
        if not marker.exists() and any(p.name not in ('trial.lock', 'watch.json', 'channel.json', 'gemini.json', 'channel-delivery.db') for p in root.iterdir()):
            raise ValueError('Нужен отдельный пустой каталог диагностики')
        write_json(marker, report)
        diagnostic_path = root / 'diagnostics.json'
        write_json(diagnostic_path, diagnostics.report_for_panel(report, [], {}, [], []))
        # Preserve earlier diagnostic outputs but never mistake one for this run.
        previous = ['desk.json', 'discussion.json', 'leads.json', 'intake.json', 'search-plan.json', 'channel-plan.json', 'channel.html', 'preview.json', 'evidence.json', 'selection.json', 'candidates.json', 'sources.json', 'collection.json']
        for name in previous:
            if (root / name).is_file():
                (root / name).replace(root / ('previous-' + name))
        try:
            report['environment'] = check()
            report['registry'] = audit_registry(settings['registry'])
            settings['publishers'] = trial_publishers(root)
            for action in ('collect', 'shortlist', 'prepare', 'preview'):
                stage = action
                if action == 'shortlist' and model is None and pool:
                    stage = 'catalog'
                    routes = []
                    try:
                        routes = editorial_preview.free_catalog()
                    except (ValueError, TypeError, KeyError, OSError):
                        report['catalog_error'] = True
                    with editorial_store.open_store(root / 'editorial.db', max_bytes=settings['max_bytes']) as db:
                        pause = db.execute("SELECT * FROM provider_pauses WHERE scope='openrouter'").fetchone()
                    if pause and pause['resume_at'] > time.time():
                        report.update(reason=pause['reason'], resume_at=pause['resume_at'])
                        routes = []
                        if not direct:
                            report['result'] = 'rate_limited'
                            break
                    if pause and pause['reason'] == 'upstream_limit' and pause['resume_at'] > time.time() - 3600:
                        routes.sort(key=lambda name: name == pause['model'])
                    report['routes'] = routes[:2]
                    if not routes and not direct:
                        report['result'] = 'catalog_unavailable' if report.get('catalog_error') else 'no_free_routes'
                        break
                    if routes:
                        settings['model'] = routes[0]
                    if len(routes) > 1:
                        settings['alternate_model'] = routes[1]
                    stage = action
                print('→', action, flush=True)
                phase_start = time.monotonic()
                result = run_job(action, root, settings, network=True, trial_key=pool,
                                 meter=report['model_calls'], direct={'gemini': writer} if writer and action == 'preview' else direct, search=search,
                                 meeting_keys=direct.get('gemini') if action == 'preview' else None)
                report.setdefault('stage_seconds', {})[action] = round(time.monotonic() - phase_start, 2)
                if action == 'collect':
                    sources = feeds = result['sources']
                    write_json(root / 'collection.json', result)
                    write_json(root / 'leads.json', settings['scout'].origins)
                    report['sources'] = dict(leads=len(settings['scout'].threads), reddit_rss=sorted(settings['scout'].fallback),
                        total=len(sources), unique=result['unique_revisions'],
                        failed_sources={k: v['error_type'] for k, v in sources.items() if v['error_type']},
                        with_items=sum(s['received'] > 0 for s in sources.values()),
                        errors=dict(Counter(s['error_type'] for s in sources.values() if s['error_type'])))
                    if not result['unique_revisions'] or not (key or direct):
                        report['result'] = 'collection_only' if result['unique_revisions'] else 'empty_collection'
                        break
                elif action == 'shortlist':
                    report[action] = result
                    groups = _load(root / 'selection.json')
                    draft = {label: [dict(summary=g['reports'][0]['summary'], score=g['score'],
                                          why=g['reports'][0]['reason'], source=g['reports'][0]['url'])
                                     for g in groups if g['topic'] == topic]
                             for topic, label in editorial_preview.SECTIONS.items()}
                    write_json(root / 'candidates.json', {'ПРОВЕРКА НЕ ЗАВЕРШЕНА': draft})
                    report['candidates'] = {label: len(items) for label, items in draft.items()}
                    if not groups:
                        if any(k.startswith('invalid_') for k in result):
                            report['result'] = 'invalid_assessment'
                        elif result.get('failed'):
                            report['result'] = 'assessment_failed'
                        else:
                            report['result'] = 'no_candidates'
                        break
                    # Do not split a group just to stay within the document limit.
                    refs = []
                    for group in groups:
                        batch = [row['revision'] for row in group['reports']]
                        if len(refs) + len(batch) <= 40:
                            refs.extend(batch)
                    if not refs:
                        report['result'] = 'document_limit'
                        break
                    settings['revisions'] = refs
                elif action == 'prepare':
                    report[action] = result
                    pages = _load(root / 'sources.json')
                    try:
                        audit = audit_publishers(root)
                        documents = [{k: v for k, v in entry.items() if k != 'claimed_author'}
                                     for entry in audit['documents']]
                    except Exception:
                        report['document_audit_error'] = True
                    report['flags'] = dict(Counter(flag for p in pages.values() for flag in p.get('flags', [])))
                else:
                    skipped = result.pop('skipped')
                    for group in groups:
                        events.append(dict(topic=group['topic'], reasons=skipped.get(group['event_id'], []),
                            documents=[row['revision'][:12] for row in group['reports']]))
                    report['skipped'] = dict(Counter(reason for reasons in skipped.values() for reason in reasons))
                    report[action] = result
                    report['result'] = 'preview' if result['parts'] else 'no_verified_stories'
            stage = 'status'
            report['storage'] = run_job('status', root, settings)
        except Exception as exc:
            # Never echo provider bodies, untrusted text, headers or local paths.
            report.update(result='failed', stage=stage, error=type(exc).__name__)
        finally:
            calls = report['model_calls']
            if report['result'] in ('assessment_failed', 'no_candidates') and calls and calls[-1]['status'] != 200:
                report['result'] = {429: 'rate_limited', 401: 'authentication_failed',
                                    404: 'route_unavailable'}.get(calls[-1]['status'], 'provider_error')
            for call in calls:
                if call['status'] == 429:
                    call['resume_nsk'] = datetime.fromtimestamp(call['resume_at'], now.tzinfo).isoformat()
                    if call['provider'] == 'openrouter' and call.get('pause_scope') == 'provider':
                        report.update(reason=call['reason'], resume_at=call['resume_at'])
            if 'resume_at' in report:
                report['resume_nsk'] = datetime.fromtimestamp(report['resume_at'], now.tzinfo).isoformat()
            report['search'] = {k: v for k, v in search.items() if k in ('tavily', 'firecrawl', 'paused', 'resume_at')}
            for name, rotation in {**direct, 'openrouter': pool}.items():
                if name == "openrouter" and not pool and "gemini" in direct:
                    continue
                attempts = [c for c in calls if c.get('provider') == name]
                report[name] = dict(attempts=len(attempts), switches=sum(a['key_number'] != b['key_number'] for a,b in zip(attempts, attempts[1:])),
                    http_errors=sum(c['status'] != 200 for c in attempts),
                    usage_responses=sum('total_tokens' in c for c in attempts),
                    prompt_tokens=sum(c.get('prompt_tokens', 0) for c in attempts),
                    completion_tokens=sum(c.get('completion_tokens', 0) for c in attempts),
                    reported_tokens=sum(c.get('total_tokens', 0) for c in attempts))
            report['seconds'] = round(time.monotonic() - started, 1)
            try:
                report['snapshot'] = diagnostics.retain(root)
            except Exception:
                report['snapshot'] = 'failed'
            try:
                if 'sources' in report:
                    report['sources']['failure_details'] = {r['source']: {k: r[k] for k in ('http', 'error', 'redirects', 'detail') if k in r}
                        for r in trace if r.get('source') in report['sources'].get('failed_sources', {})}
                details = diagnostics.report_for_panel(report, trace, feeds, documents, events)
                details['snapshot'] = report['snapshot']
                if len(json.dumps(details, ensure_ascii=False).encode()) > diagnostics.LIMIT:
                    raise ValueError('Слишком большой отчёт')
                write_json(diagnostic_path, details)
            except (OSError, ValueError):
                report['diagnostics_error'] = True
            write_json(marker, report)
    return report


def read_paper(root):
    """Read the current preview alone; never substitute a draft or previous edition."""
    path = root / 'preview.json'
    if not path.exists():
        lines = ['Выпуск не сформирован: нет проверенных заметок.']
        reasons = {'missing_documents': 'Не хватает проверенных материалов',
                   'medical_evidence': 'Недостаточно медицинских доказательств',
                   'insufficient_facts': 'Недостаточно фактов',
                   'missing_primary': 'Не найден первоисточник',
                   'contradiction': 'Источники противоречат друг другу',
                   'delivery_pending': 'Нужно уточнить доставку', 'no_material_change': 'Уже было в выпуске', 'review_budget': 'Исчерпан бюджет проверки',
                   'unsupported_number': 'В заметке появились числа без источника',
                   'review_reference': 'Неизвестная ссылка на документ', 'review_fields': 'Нет заголовка или фактов',
                   'review_body': 'Нет текста или превышен размер', 'quotation_mismatch': 'Цитата не совпала',
                   'invalid_prose_or_evidence': 'Ошибка оформления текста или подтверждения',
                   'review_unfinished': 'Ответ не завершён', 'review_json': 'Ошибка JSON',
                   'review_response_shape': 'Неожиданный формат API', 'review_not_object': 'Нет объекта статьи',
                   'no_review_route': 'Нет доступных моделей для написания', 'review_api_error': 'Сбой API при написании', 'review_failed': 'Не удалось проверить текст'}
        marker = root / 'trial.json'
        if marker.is_file():
            for reason, count in _load(marker).get('skipped', {}).items():
                if reason in reasons and type(count) is int:
                    lines.append(f'{reasons[reason]}: {count}')
        lines.append('Кандидаты доступны отдельно: news audit.')
        return '\n'.join(lines)
    data = _load(path)
    packet_data = _validate_packet(data, data['owner'], date.fromisoformat(data['day']), data['slot'])
    text = ('\n\n' + '─' * 36 + '\n\n').join(packet_data['messages'])
    return ''.join(c for c in text if c == '\n' or c.isprintable())


def audit_publishers(root, *, snapshot=None):
    """Replay the actual gates without AI, fetching, writing rules or approving stories."""
    from collections import Counter
    folder = root
    if snapshot is not None:
        if not re.fullmatch(r'[0-9]{16,21}', snapshot):
            raise ValueError('Неверный номер снимка')
        folder = root / 'snapshots' / snapshot
    pages = _load(folder / 'sources.json')
    groups = _load(folder / 'selection.json')
    policies = trial_publishers(root)
    reasons, entries = {}, []
    with diagnostics.publication_db(root, folder if snapshot else None) as db:
        decisions = automatic_decisions(db, pages, policies, reasons=reasons)
        documents = reviewed_documents(pages, decisions)
        extras = linked_dossiers(groups, pages, documents)
        gates = Counter()
        topics = {}
        for group in groups:
            refs = [r['revision'] for r in group['reports']]
            subset = extras.get(refs[0], {r: documents[r] for r in refs if r in documents})
            gates[editorial_preview.source_problem(db, group, subset) or 'ready_for_review'] += 1
            topics.update(dict.fromkeys(refs, group['topic']))
        for ref, page in pages.items():
            sources = [r[0] for r in db.execute(
                'SELECT source_id FROM publication_sources WHERE revision=? ORDER BY source_id', (ref,))]
            entries.append(dict(document=ref[:12], topic=topics.get(ref), related=[r[:12] for r in page.get('related', [])],
                                flags=page.get('flags', []), characters=len(page.get('text', '')),
                                has_author=bool(page.get('metadata', {}).get('author')),
                                has_date=bool(page.get('metadata', {}).get('published_at') or
                                              page.get('metadata', {}).get('kind') == 'github'),
                                sources=sources, host=urlsplit(page.get('url', '')).hostname,
                                claimed_author=page.get('metadata', {}).get('author'), status=reasons[ref]))
    return dict(events=dict(gates), documents=entries, secondary_search_hosts=search_hosts(policies))


def audit_candidates(root):
    """Explain existing files without re-assessing, mutating state, or opening secrets."""
    groups = _load(root / 'selection.json')
    pages = _load(root / 'sources.json') if (root / 'sources.json').exists() else {}
    result = []
    for group in groups:
        best = group['reports'][0]
        refs = {row['revision'] for row in group['reports']}
        hosts, mismatches = set(), set()
        for page in pages.values():
            if refs.intersection(page.get('related', ())) and page.get('url'):
                bucket = hosts if _matches_project(best['url'], page.get('text', '')) else mismatches
                bucket.add(urlsplit(page['url']).hostname)
        searched = bool(hosts or mismatches)
        search_state = 'found_unverified' if searched else 'no_saved_hits'
        result.append(dict(section=editorial_preview.SECTIONS.get(group['topic'], 'Архив'), score=group['score'],
                           summary=best['summary'], reason=best['reason'],
                           readable=editorial_selection.readable_summary(best['summary']),
                           source=urlsplit(best['url']).hostname, search=search_state,
                           extra_hosts=sorted(hosts), project_mismatch=sorted(mismatches),
                           checks=[pages.get(ref, {}).get('flags', ['unavailable']) for ref in sorted(refs)]))
    return {'unverified': result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('scout', 'find', 'trace', 'read', 'diagnostics', 'publishers', 'audit', 'keys', 'trial', 'check', 'registry', 'status', 'collect', 'shortlist', 'prepare', 'preview', 'serve'))
    parser.add_argument('--key-dir', type=Path)
    parser.add_argument('--root', type=Path)
    parser.add_argument('--snapshot')
    parser.add_argument('--multi', action='store_true')
    parser.add_argument('--network', action='store_true')
    parser.add_argument('--port', type=int, default=8787)
    args = parser.parse_args()
    os.umask(0o077)
    if args.action == 'check':
        print(json.dumps(check()))
        return
    if args.action == 'keys':
        if not args.key_dir:
            parser.error('Укажите --key-dir')
        settings = key_settings(args.key_dir, edit=True)
        print({name: len(values) for name, values in settings.items()})
        return
    if not args.root or not args.root.is_dir():
        parser.error('Укажите отдельный каталог --root')
    root = args.root.resolve()
    if root.stat().st_mode & 0o077:
        parser.error('Закройте каталог редакции от других пользователей (0700)')
    if args.action == 'scout':
        print(diagnostics.scout_summary(root))
        return
    if args.action == 'find':
        import sqlite3
        from contextlib import closing
        term = (args.snapshot or '').strip().lower()
        if not 3 <= len(term) <= 100:
            parser.error('Укажите часть названия или домена (3-100 знаков)')
        with closing(sqlite3.connect((root / 'editorial.db').as_uri() + '?mode=ro', uri=True)) as db:
            desk = _load(root / 'desk.json') if (root / 'desk.json').exists() else {}
            db.create_function('stage', 1, lambda ref: desk.get(ref, 'archive'))
            db.create_function('fold', 1, str.casefold)
            rows = db.execute("""SELECT published_at,title,url,source_id,
                EXISTS(SELECT 1 FROM assessments a WHERE a.revision=p.revision) AS assessed, stage(p.revision)
                FROM publications p JOIN publication_sources USING(revision)
                WHERE instr(fold(title || ' ' || summary || ' ' || url), ?) > 0
                ORDER BY published_at DESC LIMIT 20""", (term.casefold(),)).fetchall()
        print(json.dumps(rows, ensure_ascii=False) if rows else 'В сохранённых публикациях совпадений нет.')
        return
    if args.action == 'trace':
        needle = (args.snapshot or '').casefold()
        if (root / 'intake.json').exists():
            for row in _load(root / 'intake.json'):
                line = json.dumps(row, ensure_ascii=False)
                if needle in line.casefold():
                    print(line)
            if not needle:
                return
        pages = _load(root / 'sources.json')
        for item in _load(root / 'evidence.json').values():
            texts = [pages[r]['text'] for r in item['sources'] if r in pages]
            if needle and not any(needle in t.casefold() for t in [item['headline'], *texts]):
                continue
            print(json.dumps(dict(headline=item['headline'], question=item.get('question'),
                                  documents=texts if needle else list(map(len, texts))), ensure_ascii=False))
        return
    if args.action == 'read':
        print(read_paper(root))
        return
    if args.action == 'diagnostics':
        print(json.dumps(_load(root / 'diagnostics.json'), ensure_ascii=False, indent=2))
        return
    if args.action == 'publishers':
        print(json.dumps(audit_publishers(root, snapshot=args.snapshot), indent=2))
        return
    if args.action == 'audit':
        print(json.dumps(audit_candidates(root), ensure_ascii=False, indent=2))
        return
    if args.action == 'trial':
        import getpass
        import sys
        import warnings
        if not args.network:
            parser.error('Диагностика требует явного --network')
        if args.multi and not args.key_dir:
            parser.error('Для multi нужен каталог сохранённых ключей')
        os.nice(10)
        key = ''
        if args.key_dir:
            from news_prototype.editorial_env import read, CF
            values = read(args.key_dir.parent)
            settings = ({k: _parse_keys(k, values[k]) for k in KEY_FIELDS if k in values}
                        if values else key_settings(args.key_dir))
            if args.multi and all(values.get(k) for k in CF):
                os.environ['NEWS_ART_ROOT'] = str(root.resolve())
            if args.multi:
                print("Ключей Gemini:", len(settings.get("GEMINI_KEYS", [])))
            else:
                key = ','.join(settings.get('OPENROUTER_KEYS', []))
                print('Ключей OpenRouter:', len(settings.get('OPENROUTER_KEYS', [])))
        elif sys.stdin.isatty():
            with warnings.catch_warnings():
                warnings.simplefilter('error', getpass.GetPassWarning)
                key = getpass.getpass('Ключ OpenRouter :free (Enter — только сбор): ').strip()
        confirmed = {}
        if args.multi:
            if not settings.get('GEMINI_KEYS'):
                parser.error('Для multi нужны ключи Gemini')
            fields = dict(gemini='GEMINI_KEYS', tavily='TAVILY_API_KEY')
            confirmed = {name: settings[field] for name, field in fields.items() if settings.get(field)}
        result = trial(root, key=key, confirmed=confirmed)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        if result['result'] == 'failed':
            raise SystemExit(1)
        return
    config = ({'owner': 1} if args.action == 'serve' and (root / 'trial.json').is_file()
              and not (root / 'config.json').exists() else _load(root / 'config.json'))
    if args.action == 'registry':
        print(json.dumps(audit_registry(config['registry']), ensure_ascii=False))
        return
    if args.action == 'serve':
        key = root / 'tone.key'
        app = preview_app(root / 'preview.json', config['owner'], _secret(root / 'transport.key'),
                          tone_secret=_secret(key) if key.exists() else None)
        if (root/'story.key').exists():
            from news_prototype.editorial_bridge import enable_story
            enable_story(app, root, _secret(root/'story.key'),
                         [_secret(root/'transport.key'), _secret(key) if key.exists() else None])
        web.run_app(app, host='127.0.0.1', port=args.port, access_log=None)
        return
    if args.action != 'status':
        if not 0 < config.get('max_load', 0) <= 4:
            parser.error('Укажите max_load от 0 (не включая) до 4')
        os.nice(10)
    pool = None
    if args.key_dir and args.action in ('shortlist', 'preview'):
        keys = key_settings(args.key_dir).get('OPENROUTER_KEYS')
        if not keys:
            parser.error('Нет ключей OpenRouter')
        pool = Rotation(keys)
    result = run_job(args.action, root, config, network=args.network, model_key=root / 'model.key', trial_key=pool)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
