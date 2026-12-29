#!/usr/bin/env bash
# Run from a pinned checkout; never install into the video worker's environment.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root=/data/expertbot-news-trial
if [[ ! -d /data || ! -w /data || -L $root ]]; then
    echo 'Нужен доступный для записи диск /data.' >&2
    exit 1
fi
mkdir -p "$root"
[[ $(stat -c '%a:%u' "$root") == "700:$(id -u)" ]]
exec 9>"$root/bootstrap.lock"
flock -n 9 || { echo 'Диагностика уже запущена.'; exit 1; }
mkdir -p "$root/state"
python3 - <<'PY'
import os, shutil, sys
from pathlib import Path
if sys.version_info < (3, 11):
    sys.exit('Нужен Python 3.11 или новее')
if os.getloadavg()[0] >= 2 or Path('/data/expertbot-news-trial/state/PAUSE').exists():
    sys.exit('Высокая нагрузка или PAUSE. Запуск отложен.')
if shutil.disk_usage('/data').free < 5 * 1024**3:
    sys.exit('Для установки нужно минимум 5 ГиБ свободного места.')
PY
unset PYTHONPATH PYTHONHOME
python3 -m venv "$root/venv"
py="$root/venv/bin/python"
"$py" -m pip --isolated install --disable-pip-version-check -q --only-binary=:all: 'aiohttp>=3.10,<4' 'requests>=2.31,<3'
case "${1:-}" in
    keys|setup)
        "$py" -m news_prototype.editorial_worker keys --key-dir "$root/config"
        [[ $1 == setup ]] || exit 0 ;;
    multi|saved|'') ;;
    *) echo 'Допустимы setup, keys, saved, multi или запуск без параметров.' >&2; exit 2 ;;
esac
opts=()
if [[ -n ${1:-} ]]; then opts=(--key-dir "$root/config"); fi
if [[ ${1:-} == multi ]]; then opts+=(--multi); fi
exec "$py" -m news_prototype.editorial_worker trial --root "$root/state" --network "${opts[@]}"
