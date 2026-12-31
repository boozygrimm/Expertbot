"""Local research notebook. No service, network, credentials or command execution."""
import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
import re
import shutil
import tempfile
import uuid


FOLDERS = 'projects tools environments experiments research artifacts docs cache'.split()


def init(root):
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    for name in FOLDERS:
        folder = root / name
        if folder.is_symlink():
            raise ValueError(f'Ссылка вместо каталога: {name}')
        folder.mkdir(mode=0o700, exist_ok=True)


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def revision(value):
    if not re.fullmatch('[a-f0-9]{40}', value):
        raise argparse.ArgumentTypeError('Нужен полный SHA')
    return value


def record(root, args):
    init(root)
    now = datetime.now(timezone.utc)
    key = now.strftime('%Y%m%dT%H%M%S%fZ-') + uuid.uuid4().hex
    data = dict(id=key, recorded=now.isoformat(), project=args.project, sha=args.sha,
                question=args.question, outcome=args.outcome, finding=args.finding,
                next_step=args.next_step, files=[])
    # Stage on the same filesystem. The manifest is the commit point for readers.
    with tempfile.TemporaryDirectory(dir=root/'artifacts', prefix='.pending-') as tmp, \
            tempfile.TemporaryDirectory(dir=root/'research', prefix='.pending-') as draft:
        for source in args.file:
            target = Path(tmp)/source.name
            if source.is_symlink() or not source.is_file() or target.exists():
                raise ValueError(f'Ожидается обычный файл с уникальным именем: {source}')
            shutil.copyfile(source, target)
            data['files'].append(dict(name=source.name, size=target.stat().st_size, sha256=digest(target)))
        manifest = root/'research'/f'{key}.json'
        staged = Path(draft)/'entry'
        staged.write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n', encoding='utf8')
        files = root/'artifacts'/key
        files.mkdir(mode=0o700)
        try:
            for item in Path(tmp).iterdir():
                item.rename(files/item.name)
            staged.rename(manifest)
        except OSError:
            shutil.rmtree(files)
            raise
    return key


def read(root, sha=None, verify=False):
    folder = root/'research'
    if not folder.is_dir() or folder.is_symlink():
        raise ValueError('Нет журнала: проверьте --root или выполните init')
    found = False
    for path in sorted(folder.glob('*.json')):
        if path.is_symlink():
            raise ValueError('Ссылка вместо записи')
        data = json.loads(path.read_text(encoding='utf8'))
        if data['id'] != path.stem:
            raise ValueError(f'ID записи не совпадает: {path.name}')
        if sha and data['sha'] != sha:
            continue
        if verify:
            base = root/'artifacts'/path.stem
            if base.parent.is_symlink() or base.is_symlink() or not base.is_dir():
                raise ValueError(f'Неверный каталог: {path.stem}')
            for item in data['files']:
                file = base/item['name']
                if (file.name != item['name'] or file.is_symlink() or not file.is_file()
                        or file.stat().st_size != item['size'] or digest(file) != item['sha256']):
                    raise ValueError(f'Файл не прошёл проверку: {file}')
        found = True
        print(json.dumps(data, ensure_ascii=False))
    if not found:
        raise ValueError('Нет записей для проверки' if verify else 'Нет записей')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', required=True, type=Path)
    commands = parser.add_subparsers(dest='action', required=True)
    commands.add_parser('init')
    add = commands.add_parser('record')
    add.add_argument('--sha', required=True, type=revision)
    for name in ('project', 'question', 'finding', 'next-step'):
        add.add_argument('--'+name, required=True)
    add.add_argument('--outcome', choices=['passed', 'failed', 'inconclusive'], required=True)
    add.add_argument('--file', action='append', type=Path, default=[])
    for name in ('list', 'verify'):
        commands.add_parser(name).add_argument('--sha', type=revision)
    args = parser.parse_args()
    try:
        if args.action == 'init':
            init(args.root)
        elif args.action == 'record':
            print(record(args.root, args))
        else:
            read(args.root, args.sha, args.action == 'verify')
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.exit(1, f'Ошибка журнала: {exc}\n')


if __name__ == '__main__':
    main()
