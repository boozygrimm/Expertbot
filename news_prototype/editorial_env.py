"""Private trial settings; never interpret shell syntax."""
import getpass
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import warnings

from news_prototype.editorial_worker import KEY_FIELDS, _parse_keys

CF = ('CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_TOKEN')
EXTRA = ('TELEGRAM_TOKEN', 'NEWS_OWNER_ID', *CF, 'FIRECRAWL_API_KEY')
FIXED = {'NEWS_CHANNEL': '@alcocoola', 'NEWS_ART': 'FREE'}


def validate(name, value):
    if name in KEY_FIELDS:
        return ','.join(_parse_keys(name, value))
    patterns = {'NEWS_OWNER_ID': r'[1-9]\d{0,15}', 'TELEGRAM_TOKEN': r'\d+:[A-Za-z0-9_-]{20,}',
                CF[0]: r'[a-fA-F0-9]{32}'}
    if name in FIXED and value == FIXED[name]:
        return value
    parts = [v.strip() for v in value.split(',')] if name in CF else [value]
    if name not in EXTRA or not all(re.fullmatch(patterns.get(name, r'[A-Za-z0-9._~-]+'), v, re.ASCII) for v in parts):
        raise ValueError('Неверное поле или формат .env')
    return ','.join(parts)


def accounts(values):
    ids, tokens = (values[k].split(',') if values.get(k) else [] for k in CF)
    if len(ids) != len(tokens) or len(set(v.lower() for v in ids)) != len(ids):
        raise ValueError('Проверьте пары Cloudflare')
    return list(zip(ids, tokens))


def read(root):
    path = root / '.env'
    values = {}
    if path.is_symlink():
        raise ValueError('Ссылка вместо .env')
    if path.exists():
        info = path.lstat()
        if info.st_uid != os.getuid() or info.st_mode != stat.S_IFREG | 0o600:
            raise ValueError('Проверьте владельца и права .env (600)')
        for line in path.read_text().splitlines():
            if not line or line.startswith('#'):
                continue
            name, _, value = line.partition('=')
            if name in values:
                raise ValueError('Повтор поля .env')
            values[name] = validate(name, value)
    return values


def setup(root, edit=False):
    values = read(root)
    first = not (root / '.env').exists()
    if first:
        from news_prototype.editorial_worker import key_settings
        values.update({k: ','.join(v) for k, v in key_settings(root / 'config').items()})
    values['NEWS_CHANNEL'] = FIXED['NEWS_CHANNEL']
    print('Скрытый ввод. Enter — оставить, минус — удалить. Несколько ключей через запятую.')
    print('Cloudflare: только бесплатные аккаунты без перерасхода. ID и токены в одинаковом порядке.')
    with warnings.catch_warnings():
        warnings.simplefilter('error', getpass.GetPassWarning)
        for name in (*KEY_FIELDS, *EXTRA):
            if not edit and (name in values or name == 'FIRECRAWL_API_KEY'):
                continue
            while True:
                value = getpass.getpass(name + ': ').strip()
                if value == '-':
                    values.pop(name, None)
                elif value:
                    try:
                        values[name] = validate(name, value)
                    except ValueError:
                        print('Проверьте формат:', name)
                        continue
                break
    values.pop('NEWS_ART', None)  # legacy FREE, images policy now lives in channel.json
    if sum(bool(values.get(k)) for k in CF) == 1:
        sys.exit('Для Cloudflare укажите и ID, и токен либо удалите оба через ./news keys.')
    accounts(values)
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        path = Path(tmp) / 'settings'
        with path.open('w') as out:
            os.fchmod(out.fileno(), 0o600)
            for name, value in values.items():
                print(name, '=', value, sep='', file=out)
        path.replace(root / '.env')
    print('Сохранено. Для замены значений: ./news keys')


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    try:
        if sys.argv[2] != 'status':
            setup(folder, sys.argv[2] == 'keys')
        settings = read(folder)
        if not settings:
            print('Сначала ./news setup')
        for field in (*KEY_FIELDS, *EXTRA):
            print(field, len(settings[field].split(',')) if field in settings else '—')
    except (Exception, KeyboardInterrupt) as exc:
        sys.exit('Настройка остановлена. Проверьте права и формат: ' + type(exc).__name__)
