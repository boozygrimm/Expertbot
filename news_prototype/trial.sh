#!/usr/bin/env bash
# Run from a pinned checkout; never install into the video worker's environment.
set -euo pipefail
umask 077
cd "$(dirname "$(readlink -f "$0")")/.."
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
unset PYTHONPATH PYTHONHOME
py="$root/venv/bin/python"
case "${1:-}" in
    serve)
        [[ $# == 1 ]] || exit 2
        flock -u 9
        exec "$py" -m news_prototype.editorial_worker serve --root "$root/state" ;;
    timer-on|timer-off)
        [[ $# == 1 ]] || exit 2
        if [[ $1 == timer-on ]]; then
            systemd-run --user --unit=expertbot-news-hourly --on-active=10s --on-unit-active=30s \
                --timer-property=AccuracySec=1s "$root/news" tick
        else
            systemctl --user stop expertbot-news-hourly.timer
        fi
        exit 0 ;;
    auto-on|auto-off|auto-status)
        [[ $# == 1 ]] || exit 2
        exec "$py" -m news_prototype.editorial_cycle "$root/state" "$1" ;;
    story-preview|story-publish)
        [[ $# == 1 ]] || exit 2
        exec "$py" -m news_prototype.editorial_publish "$root/state" "$1" ;;
    story) shift; exec "$py" -m news_prototype.editorial_manual "$root/state" "$@" ;;
    tick) [[ $# == 1 ]] || exit 2
        [[ ! -e $root/state/PAUSE ]] || exit 0
        if [[ -f $root/state/hourly.json ]]; then
            "$py" -m news_prototype.editorial_publish "$root/state" tick
        fi
        if [[ -f $root/state/automatic.json ]]; then
            exec "$py" -m news_prototype.editorial_cycle "$root/state" refill
        fi ;;
    queue|cancel|plan|schedule)
        if [[ -f $root/state/automatic.json && $1 != queue ]]; then echo 'Сначала ./news auto-off'; exit 1; fi
        [[ $# == 1 ]] || exit 2
        exec "$py" -m news_prototype.editorial_publish "$root/state" "$1" ;;
    exam) shift; exec "$py" -m news_prototype.editorial_exam "$root/state" "$@" ;;
    scout|trace|find) exec "$py" -m news_prototype.editorial_worker "$1" --root "$root/state" --snapshot "${2:-}" ;;
    setup|keys|status) exec "$py" -m news_prototype.editorial_env "$root" "$1" ;;
esac
if [[ ${1:-} == art-test ]]; then
    [[ $# == 1 ]] || exit 2
    exec "$py" -m news_prototype.editorial_art_test "$root/illustrations/flux-test"
fi
if [[ ${1:-} == preview || ${1:-} == publish || ${1:-} == channel-check ]]; then
    [[ $# == 1 ]] || exit 2
    exec "$py" -m news_prototype.editorial_publish "$root/state" "$1"
fi
if [[ ${1:-} == channel ]]; then shift; [[ $# -le 1 ]]; exec "$py" -m news_prototype.editorial_channel "$root/state" "$@"; fi
if [[ ${1:-} == publishers && $# == 2 ]]; then
    [[ $# == 2 && $2 =~ ^[0-9]{16,21}$ ]] || { echo 'Укажите номер снимка.'; exit 2; }
    exec "$py" -m news_prototype.editorial_worker "$1" --root "$root/state" --snapshot "$2"
fi
if [[ ${1:-} == diagnostics || ${1:-} == publishers || ${1:-} == audit || ${1:-} == read ]]; then
    exec "$py" -m news_prototype.editorial_worker "$1" --root "$root/state"
fi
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
if [[ ! -x $py ]]; then python3 -m venv "$root/venv"; fi
"$py" -m pip --isolated install --disable-pip-version-check -q --only-binary=:all: 'aiohttp>=3.10,<4' 'requests>=2.31,<3' 'Pillow>=10,<14'
# Installation is explicit. Updating never starts the collector or opens the key file.
if [[ ${1:-} == update ]]; then
    [[ ${2:-} =~ ^[0-9a-f]{40}$ ]] || { echo 'Укажите полный SHA проверенного коммита.'; exit 2; }
    work=$(mktemp -d)
    trap 'rm -rf -- "$work"' EXIT
    curl -fsSL --max-time 180 "https://codeload.github.com/boozygrimm/Expertbot/tar.gz/$2" |
        tar -xz -C "$work" --strip-components=1 --no-same-owner
    # Delegate packaging and dependency checks to the pinned new installer.
    (flock -u 9; bash "$work/news_prototype/trial.sh" install)
    exit 0
fi
if [[ ${1:-} == install ]]; then
    release=$(mktemp -d "$root/release.XXXXXXXX")
    mkdir "$release/handlers" "$release/news_prototype"
    cp key_rotation.py "$release/"
    cp handlers/{__init__,search_api,image_providers}.py "$release/handlers/"
    cp news_prototype/{*.py,trial.sh,alkokula.jpg} "$release/news_prototype/"
    chmod 700 "$release/news_prototype/trial.sh"
    (cd "$release" && "$py" -m news_prototype.editorial_worker check &&
        "$py" -c 'from news_prototype import editorial_env, editorial_publish, editorial_art_test, editorial_art, editorial_hourly, editorial_manual, editorial_cycle')
    if [[ -L $root/news ]]; then
        ln -s "$(readlink "$root/news")" "$release/previous"
        mv -Tf "$release/previous" "$root/previous"
    elif [[ -e $root/news ]]; then
        echo 'Путь news занят.' >&2; exit 1
    fi
    ln -s "$release/news_prototype/trial.sh" "$release/current"
    mv -Tf "$release/current" "$root/news"
    echo "Готово: $root/news audit (без сети) или $root/news multi (пробный выпуск)"
    exit 0
fi
case "${1:-}" in
    multi|saved|'') ;;
    *) echo 'Допустимы setup, keys, saved, multi или запуск без параметров.' >&2; exit 2 ;;
esac
opts=()
if [[ -n ${1:-} ]]; then opts=(--key-dir "$root/config"); fi
if [[ ${1:-} == multi ]]; then opts+=(--multi); fi
exec "$py" -m news_prototype.editorial_worker trial --root "$root/state" --network "${opts[@]}"
