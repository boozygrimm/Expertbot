"""Latest Android APK release metadata (GitHub Releases), shared by the bot and the RAID API.

The bot hands the APK straight to Telegram, while the Mini App only needs to
tell the player that a newer build exists and give them a link. Both paths read
the same GitHub release, so the lookup, its cache and the asset naming live
here instead of being copied into two modules.

Distribution model (see SESSION_NOTES): the `direct` flavor self-updates from
GitHub Releases, the `store` flavor updates through the store only. The running
build reports which flavor it is, so the Mini App can offer the right action.
"""
from __future__ import annotations

import logging
import os
import re
import time

import aiohttp

logger = logging.getLogger(__name__)

DEFAULT_RAID_GITHUB_REPO = 'boozygrimm/Expertbot'
APK_RELEASE_CACHE_TTL_SEC = 900.0
MAX_APK_DOWNLOAD_BYTES = 45 * 1024 * 1024

_APK_RELEASE_CACHE: dict[str, object] = {'fetched_at': 0.0, 'info': None}


def raid_github_repo() -> str:
    raw = (os.getenv('RAID_GITHUB_REPO') or DEFAULT_RAID_GITHUB_REPO).strip().strip('/')
    return raw if '/' in raw else DEFAULT_RAID_GITHUB_REPO


def raid_apk_releases_url() -> str:
    override = (os.getenv('RAID_APK_RELEASES_URL') or '').strip()
    if override:
        return override
    return f'https://github.com/{raid_github_repo()}/releases/latest'


def _pick_direct_apk_asset(assets: list) -> dict | None:
    """Pick the direct-release APK asset (fallback: any release APK, then any APK)."""
    if not isinstance(assets, list):
        return None
    valid: list[dict] = []
    for item in assets:
        if not isinstance(item, dict):
            continue
        name = str(item.get('name') or '').strip()
        url = str(item.get('browser_download_url') or '').strip()
        if not name.lower().endswith('.apk') or not url.startswith('https://'):
            continue
        valid.append(item)
    if not valid:
        return None
    for item in valid:
        if item['name'].lower().endswith('-direct-release.apk'):
            return item
    for item in valid:
        low = item['name'].lower()
        if 'direct' in low and 'debug' not in low:
            return item
    for item in valid:
        if 'debug' not in item['name'].lower():
            return item
    return valid[0]


async def _fetch_apk_info_via_redirect(repo: str) -> dict | None:
    """Resolve latest APK release via github.com/releases/latest 302 redirect (no API rate limit)."""
    latest_url = f'https://github.com/{repo}/releases/latest'
    headers = {'User-Agent': 'Expertbot-RAID-Launcher'}
    try:
        timeout = aiohttp.ClientTimeout(total=10)
        async with aiohttp.ClientSession(timeout=timeout, headers=headers) as session:
            async with session.get(latest_url, allow_redirects=False) as resp:
                loc = str(resp.headers.get('Location') or '').strip()
            if not loc or '/releases/tag/' not in loc:
                logger.warning('GitHub releases/latest redirect missing Location (HTTP %s)', resp.status)
                return None
            tag = loc.rsplit('/releases/tag/', 1)[-1].split('?', 1)[0].strip('/')
            if not tag:
                return None
            version = re.sub(r'^(?:apk-)?v', '', tag, flags=re.IGNORECASE) or tag
            filename = f'raid-{version}-direct-release.apk'
            download_url = f'https://github.com/{repo}/releases/download/{tag}/{filename}'
            release_url = f'https://github.com/{repo}/releases/tag/{tag}'
            size = 0
            try:
                async with session.get(
                    download_url,
                    headers={'Range': 'bytes=0-0'},
                    allow_redirects=True,
                ) as probe_resp:
                    if probe_resp.status == 404:
                        logger.warning('Expected APK asset not found at %s (HTTP 404)', download_url)
                        return None
                    if probe_resp.status == 206:
                        content_range = str(probe_resp.headers.get('Content-Range') or '')
                        if '/' in content_range:
                            total_str = content_range.rsplit('/', 1)[-1].strip()
                            if total_str.isdigit():
                                parsed_size = int(total_str)
                                if parsed_size >= 65536:
                                    size = parsed_size
                    elif probe_resp.status == 200:
                        parsed_size = int(probe_resp.headers.get('Content-Length') or 0)
                        if parsed_size >= 65536:
                            size = parsed_size
            except Exception as head_exc:
                logger.debug('Range probe for APK asset skipped: %s', type(head_exc).__name__)
            return {
                'tag': tag,
                'version': version,
                'filename': filename,
                'download_url': download_url,
                # The workflow always publishes SHA256SUMS.txt beside the APK;
                # the installer refuses a file it cannot verify.
                'sums_url': f'https://github.com/{repo}/releases/download/{tag}/SHA256SUMS.txt',
                'release_url': release_url,
                'size': size,
            }
    except Exception as exc:
        logger.warning('Не удалось определить релиз APK по редиректу GitHub: %s: %s', type(exc).__name__, exc)
        return None


async def _fetch_apk_info_via_api(repo: str) -> dict | None:
    """Fallback metadata lookup via GitHub REST API (subject to anonymous IP rate limit)."""
    api_url = f'https://api.github.com/repos/{repo}/releases/latest'
    headers = {
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'Expertbot-RAID-Launcher',
    }
    try:
        timeout = aiohttp.ClientTimeout(total=10)
        async with aiohttp.ClientSession(timeout=timeout, headers=headers) as session:
            async with session.get(api_url) as resp:
                if resp.status != 200:
                    logger.warning('GitHub latest release API HTTP %s (%s)', resp.status, api_url)
                    return None
                data = await resp.json()
    except Exception as exc:
        logger.warning('Не удалось получить последний релиз APK с GitHub API: %s: %s', type(exc).__name__, exc)
        return None

    asset = _pick_direct_apk_asset(data.get('assets') if isinstance(data, dict) else [])
    if not asset:
        return None

    tag = str(data.get('tag_name') or '').strip()
    version = re.sub(r'^(?:apk-)?v', '', tag, flags=re.IGNORECASE) or tag or 'latest'
    return {
        'tag': tag or asset['name'],
        'version': version,
        'filename': str(asset.get('name') or 'raid-android.apk').strip(),
        'download_url': str(asset.get('browser_download_url') or '').strip(),
        'release_url': str(data.get('html_url') or raid_apk_releases_url()).strip(),
        'size': int(asset.get('size') or 0),
    }


async def fetch_latest_android_apk_info(*, force: bool = False) -> dict | None:
    """Fetch latest Android APK release metadata from GitHub Releases (15-min cache)."""
    now = time.monotonic()
    cached = _APK_RELEASE_CACHE.get('info')
    fetched_at = float(_APK_RELEASE_CACHE.get('fetched_at') or 0.0)
    if not force and isinstance(cached, dict) and (now - fetched_at) < APK_RELEASE_CACHE_TTL_SEC:
        return dict(cached)

    repo = raid_github_repo()
    info = await _fetch_apk_info_via_redirect(repo)
    if not info:
        info = await _fetch_apk_info_via_api(repo)
    if not info:
        return dict(cached) if isinstance(cached, dict) else None

    _APK_RELEASE_CACHE['fetched_at'] = now
    _APK_RELEASE_CACHE['info'] = info
    return dict(info)


async def download_apk_bytes(download_url: str) -> bytes | None:
    """Download APK bytes from GitHub Releases within Telegram's upload limit."""
    if not download_url or not download_url.startswith('https://'):
        return None
    headers = {'User-Agent': 'Expertbot-RAID-Launcher'}
    try:
        timeout = aiohttp.ClientTimeout(total=90, sock_read=30)
        async with aiohttp.ClientSession(timeout=timeout, headers=headers) as session:
            async with session.get(download_url, allow_redirects=True) as resp:
                if resp.status != 200:
                    logger.warning('APK download HTTP %s (%s)', resp.status, download_url)
                    return None
                content_len = int(resp.headers.get('Content-Length') or 0)
                if content_len > MAX_APK_DOWNLOAD_BYTES:
                    logger.warning('APK превышает лимит Telegram: %s байт', content_len)
                    return None
                buf = bytearray()
                async for chunk in resp.content.iter_chunked(64 * 1024):
                    buf.extend(chunk)
                    if len(buf) > MAX_APK_DOWNLOAD_BYTES:
                        logger.warning('APK превысил лимит при скачивании (> %s байт)', MAX_APK_DOWNLOAD_BYTES)
                        return None
                return bytes(buf) if buf else None
    except Exception as exc:
        logger.warning('Не удалось скачать APK: %s: %s', type(exc).__name__, exc)
        return None


def version_tuple(raw: str) -> tuple[int, ...]:
    """'1.2.10' -> (1, 2, 10). Suffixes and junk after the numbers are ignored."""
    out: list[int] = []
    for part in str(raw or '').strip().split('-')[0].split('.'):
        digits = re.match(r'\d+', part.strip())
        if not digits:
            break
        out.append(int(digits.group(0)))
    return tuple(out)


def is_debug_build_version(local: str) -> bool:
    """Debug APKs use Gradle's `-debug` version suffix and have a separate package id."""
    return bool(re.search(r'(?:^|-)debug(?:-|$)', str(local or '').strip(), flags=re.IGNORECASE))


def is_newer_version(remote: str, local: str) -> bool:
    """True when `remote` is strictly newer than `local` (semver-ish compare)."""
    r = version_tuple(remote)
    l = version_tuple(local)
    if not r:
        return False
    if not l:
        return True
    width = max(len(r), len(l))
    r += (0,) * (width - len(r))
    l += (0,) * (width - len(l))
    return r > l
