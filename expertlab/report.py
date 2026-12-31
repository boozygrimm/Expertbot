"""Read-only Expertbot CI history, including errors hidden by successful reruns."""
import argparse
import json
import re
import subprocess
import sys


def get(path):
    raw = subprocess.check_output(['gh', 'api', 'repos/boozygrimm/Expertbot/' + path])
    return json.loads(raw)


def pages(path, field=None):
    path += '&' if '?' in path else '?'
    page = 1
    while True:
        data = get(f'{path}per_page=100&page={page}')
        rows = data[field] if field else data
        yield from rows
        if len(rows) < 100:
            return
        page += 1


def find_probe(sha):
    if not re.fullmatch('[0-9a-f]{40}', sha):
        raise ValueError('Нужен полный SHA коммита')
    runs = pages(f'actions/runs?head_sha={sha}', 'workflow_runs')
    ids = [r['id'] for r in runs if r['head_sha'] == sha
           and r['path'] == '.github/workflows/expertlab.yml']
    if not ids:
        raise ValueError('Для этого SHA нет запуска ExpertLab')
    if len(ids) > 1:
        raise ValueError(f'Укажите номер запуска и --probe: {ids}')
    return ids[0]


def text(value):
    return ' '.join(''.join(c if c.isprintable() else ' ' for c in value).split())[:400]


def report(number, expected=None, probe=False, png=None):
    path = f'actions/runs/{number}'
    run = get(path)
    sha = run['head_sha']
    if expected is not None and sha != expected:
        raise ValueError('SHA запуска не совпадает с ожидаемым')
    result = run['conclusion'] or run['status']
    print(f"#{number} {sha} | {result}")
    notebook = run.get('path') == '.github/workflows/expertlab-verify.yml'
    install = run.get('path') == '.github/workflows/expertlab-attic.yml'
    if (notebook or install) and (run.get('head_branch') != 'main' or run.get('event') != 'workflow_dispatch'):
        raise ValueError('Неожиданный источник проверки журнала')
    kind = 'notebook' if notebook else 'hosted'
    name = 'ExpertLab / verify' if notebook else 'ExpertLab / probe'
    cards = []
    if png:
        if not expected or not re.fullmatch('[a-f0-9]{40}', expected):
            raise ValueError('PNG требует полный SHA')
        if not notebook and run.get('path') != '.github/workflows/expertlab.yml':
            raise ValueError('Неизвестный workflow')
    if install:
        kind, name = 'attic', 'ExpertLab / attic'
    verified = False
    for attempt in range(1, run['run_attempt'] + 1):
        print(f'Попытка {attempt}')
        for job in pages(f'{path}/attempts/{attempt}/jobs', 'jobs'):
            state = job['conclusion'] or job['status']
            if state == 'skipped':
                continue
            print(f"  {state}: {text(job['name'])}")
            is_probe = job['name'] == name and state == 'success'
            is_status = run.get('path') == '.github/workflows/expertlab-status.yml' and state == 'success'
            if not (is_probe or is_status) and state not in ('failure', 'timed_out', 'cancelled'):
                continue
            check = int(job['check_run_url'].rsplit('/', 1)[1])
            for item in pages(f'check-runs/{check}/annotations'):
                if item['message'].startswith('expertlab-png-v1 '):
                    if png and is_probe and attempt == run['run_attempt'] and item['annotation_level'] == 'notice':
                        prefix = f'expertlab-png-v1 {kind} {sha} {number} {attempt} '
                        if item['message'].startswith(prefix):
                            cards.append(item['message'][len(prefix):])
                    continue
                print('    |', text(item['message']))
                if (is_probe and attempt == run['run_attempt'] and item['annotation_level'] == 'notice'
                        and item['message'] == f'expertlab-v1 {kind} {sha} {number} {attempt}'):
                    verified = True
    if (probe or notebook or install or png) and not verified:
        raise ValueError('Нет подтверждения ExpertLab для последней попытки')
    if png and result == 'success':
        from verify_vm import decode, SHA256
        if len(cards) != 1:
            raise ValueError("Нет единственной квитанции PNG для ожидаемой ревизии")
        card = cards[0]
        before, after, encoded = card.split(' ')
        if (before,after) not in ([('running','running'),('suspended','running')] if notebook else [('na','na')]):
            raise ValueError('Неверное состояние')
        raw = decode(encoded)
        with open(png, 'xb') as stream:
            stream.write(raw)
        print(kind, before, '->', after, len(raw), SHA256)
    return 0 if result == 'success' else 1


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run', type=int, nargs='?')
    parser.add_argument('--sha', help='Require exact head SHA')
    parser.add_argument('--probe', action='store_true', help='Require hosted ExpertLab notice')
    parser.add_argument('--png', help='Save verified public test card to a new file')
    args = parser.parse_args()
    try:
        if args.run is None:
            if not args.sha:
                parser.error('Укажите номер запуска или --sha')
            args.run = find_probe(args.sha)
            args.probe = True
        sys.exit(report(args.run, args.sha, args.probe, args.png))
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as exc:
        sys.exit(f'Не удалось проверить запуск: {exc}')
