"""Check fixed editorial settings on the host that owns them. Never export values."""
import json
import os
from pathlib import Path
import stat


PROVIDER_FIELDS = ('GEMINI_KEYS', 'GROQ_KEYS', 'OPENROUTER_KEYS', 'TAVILY_API_KEY', 'FIRECRAWL_API_KEY')


def provider_flags(path, *, pool=False):
    try:
        if path.resolve() != path:
            return None
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)) as stream:
            info = os.fstat(stream.fileno())
            if (info.st_uid != os.getuid() or info.st_mode != stat.S_IFREG | 0o600 or info.st_size > 65536):
                return None
            flags = dict.fromkeys(PROVIDER_FIELDS, False)
            if pool:
                flags["gemini_unique"] = 0
            for line in stream:
                field, _, value = line.partition('=')
                if field in PROVIDER_FIELDS:
                    flags[field] = any(item.strip() for item in value.split(','))
                    if pool and field == "GEMINI_KEYS":
                        flags["gemini_unique"] = len({v.strip() for v in value.split(",") if v.strip()})
            return flags
    except (OSError, UnicodeError, RuntimeError):
        return None


def provider_presence(root, source):
    report = dict(studio=None)
    try:
        ident, name, key = studio_config(root)
        machine = studio_request(ident, key)
        if (machine.get('id'), machine.get('name'), machine.get('guestUser')) != (ident, name, 'user'):
            return report
        code = source + "\nprint(json.dumps(provider_flags(Path('/data/expertbot-news-trial/.env'))))"
        reply = studio_request(ident, key, program=code)
        if reply.get('exitCode') == 0 and not any(reply.get(k) for k in ('stderr','truncated','timedOut')):
            data = json.loads(reply['stdout'])
            if isinstance(data, dict) and set(data) == set(PROVIDER_FIELDS) and all(type(v) is bool for v in data.values()):
                report['studio'] = data
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return report
