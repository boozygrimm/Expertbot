#!/usr/bin/env bash
# Shared CI routing entry point, also exercised in an isolated Git repository.
set -euo pipefail
CI_EVENT_NAME=${CI_EVENT_NAME:-}
CI_PR_BASE_SHA=${CI_PR_BASE_SHA:-}
CI_BEFORE=${CI_BEFORE:-}
: "${GITHUB_OUTPUT:?GITHUB_OUTPUT must be set}"

HEAD_SHA=$(git rev-parse HEAD)
BASE_SHA=''
if [ "$CI_EVENT_NAME" = "pull_request" ]; then
  # Use the event's exact base, not a possibly stale local tracking branch.
  if [[ "$CI_PR_BASE_SHA" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]] && [[ ! "$CI_PR_BASE_SHA" =~ ^0+$ ]] && ! git cat-file -e "$CI_PR_BASE_SHA^{commit}" 2>/dev/null; then
    git fetch --no-tags --depth=25 origin "$CI_PR_BASE_SHA" || true
  fi
  BASE_SHA=$(PYTHONPATH=. python3 -m tests._suite_split diff-base --event pull_request --base-ref "$CI_PR_BASE_SHA" --head "$HEAD_SHA") || BASE_SHA=''
  if [ -z "$BASE_SHA" ] && [ "$(git rev-parse --is-shallow-repository)" = "true" ] && [[ "$CI_PR_BASE_SHA" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]]; then
    git fetch --no-tags --unshallow origin "$CI_PR_BASE_SHA" "$HEAD_SHA" || true
    BASE_SHA=$(PYTHONPATH=. python3 -m tests._suite_split diff-base --event pull_request --base-ref "$CI_PR_BASE_SHA" --head "$HEAD_SHA") || BASE_SHA=''
  fi
elif [ "$CI_EVENT_NAME" = "push" ]; then
  # The push can contain several commits; HEAD~1 would miss earlier changes.
  if [[ "$CI_BEFORE" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]] && [[ ! "$CI_BEFORE" =~ ^0+$ ]] && ! git cat-file -e "$CI_BEFORE^{commit}" 2>/dev/null; then
    git fetch --no-tags --depth=1 origin "$CI_BEFORE" || true
  fi
  BASE_SHA=$(PYTHONPATH=. python3 -m tests._suite_split diff-base --event push --before "$CI_BEFORE" --head "$HEAD_SHA") || BASE_SHA=''
fi
if [ -z "$BASE_SHA" ]; then
  FILES=ALL
else
  FILES=$(PYTHONPATH=. python3 -m tests._suite_split changed-files --base "$BASE_SHA" --head "$HEAD_SHA") || FILES=ALL
fi
echo "Changed files ($BASE_SHA..$HEAD_SHA):"
echo "$FILES"

if [ "$FILES" = "ALL" ]; then
  echo "python_core=true" >> "$GITHUB_OUTPUT"
  echo "python_studio=true" >> "$GITHUB_OUTPUT"
  echo "python_studio_mode=full" >> "$GITHUB_OUTPUT"
  echo "python_scheduler_smoke=false" >> "$GITHUB_OUTPUT"
  echo "miniapp=true" >> "$GITHUB_OUTPUT"
  echo "miniapp_mode=full" >> "$GITHUB_OUTPUT"
  echo "snowball_miniapp=true" >> "$GITHUB_OUTPUT"
  echo "documentation=false" >> "$GITHUB_OUTPUT"
  exit 0
fi

# Чисто документационная правка: все изменённые файлы — .md на любых путях
# (включая design/ и miniapp_preview/event_template/), либо картинки-ассеты
# под design/ (арт-превью ивентов: бинарь не меняет поведение). По AGENTS.md
# такие правки проверяются только diff-check в job documentation: код не
# тронут, а test_documentation/test_suite_split уже в core-наборе и гоняются
# на кодовых изменениях. Без этого перехвата design/*.md запускал core+studio,
# а любой файл под miniapp_preview/ (включая .md шаблона) — RAID-тесты.
# Картинки раньше ломали «только .md» проверку, и арт-PR гонял core+studio.
DOC_ONLY=false
if [ -n "$FILES" ] && ! tr '[:upper:]' '[:lower:]' <<< "$FILES" | grep -qvE '(\.md$|^design/.*\.(jpg|jpeg|png|webp|gif|svg)$)'; then
  DOC_ONLY=true
fi
if [ "$DOC_ONLY" = "true" ]; then
  echo "documentation=true" >> "$GITHUB_OUTPUT"
else
  echo "documentation=false" >> "$GITHUB_OUTPUT"
fi

if [ "$DOC_ONLY" = "true" ]; then
  echo "miniapp=false" >> "$GITHUB_OUTPUT"
elif grep -qE '^(miniapp_preview/|lunapark-raid-magitech\.html$|raid-manifest\.json$|\.gitattributes$|\.github/workflows/checks\.yml$|tests/_ci_filter\.sh$|tests/_suite_split\.py$)' <<< "$FILES"; then
  echo "miniapp=true" >> "$GITHUB_OUTPUT"
else
  echo "miniapp=false" >> "$GITHUB_OUTPUT"
fi

# Снежная Mini App («Снежки», snowball_miniapp/ → snowball.html): своя сборка и
# свои node-тесты без зависимостей. Отдельный выход, чтобы правки RAID не
# запускали снежную сборку, а снежные — RAID.
if [ "$DOC_ONLY" = "true" ]; then
  echo "snowball_miniapp=false" >> "$GITHUB_OUTPUT"
elif grep -qE '^(snowball_miniapp/|snowball_art/|snowball\.html$|\.gitattributes$|\.github/workflows/checks\.yml$|tests/_ci_filter\.sh$|tests/_suite_split\.py$)' <<< "$FILES"; then
  echo "snowball_miniapp=true" >> "$GITHUB_OUTPUT"
else
  echo "snowball_miniapp=false" >> "$GITHUB_OUTPUT"
fi

# На PR правки UI/Гаража/музыки/ассетов/переводов/CSS/HTML гоняют быстрый прогон (~30с: unit + целевые UI/music/i18n тесты).
# Полный 6-шардовый прогон запускается при правках боевого ядра, сейвов, integration.test.cjs, фильтра CI или при push в main.
#
# Release note "Что нового" (raid_magitech.html + locale_en.js): важен не файл, а характер
# правки. Если тронуты только сами записи (строка <li data-release="N"> в HTML или
# `N: "<b>…"` в locale_en.js), быстрого прогона достаточно: unit-шарды проверяют текущую
# запись и каталог EN, а быстрый срез интеграции гоняет update-notice тесты. Любая
# структурная правка этих файлов (разметка, ключи, переносы блоков) идёт полным прогоном.
RELEASE_NOTE_FILES_RE='^miniapp_preview/(raid_magitech\.html|src/locale_en\.js)$'
HAS_RELEASE_NOTE=false
RELEASE_NOTE_TEXT_ONLY=false
if grep -qE "$RELEASE_NOTE_FILES_RE" <<< "$FILES"; then
  HAS_RELEASE_NOTE=true
  if [ "$CI_EVENT_NAME" = "pull_request" ]; then
    # Inspect every changed line in each hunk (including empty and +/- lines).
    # Binary, mode-only, missing or unreadable diffs must take the full path.
    if git diff --no-color --no-ext-diff --no-textconv --no-renames -U0 "$BASE_SHA" "$HEAD_SHA" -- miniapp_preview/raid_magitech.html miniapp_preview/src/locale_en.js 2>/dev/null | awk '
      /^diff --git / { if (file && !has_hunk) bad=1; file=1; has_hunk=0; in_hunk=0; next }
      /^(old mode |new mode |new file mode |deleted file mode |Binary files |GIT binary patch)/ { bad=1 }
      /^@@ / { has_hunk=1; in_hunk=1; next }
      in_hunk && /^[+-]/ {
        seen=1; line=substr($0, 2)
        if (line !~ /^[[:space:]]*<li data-release="[0-9]+">.*<\/li>[[:space:]]*$/ &&
            line !~ /^[[:space:]]*[0-9]+: "([^"\\]|\\.)*",?[[:space:]]*$/) bad=1
      }
      END { if (file && !has_hunk) bad=1; exit !(file && seen && !bad) }
    '; then
      RELEASE_NOTE_TEXT_ONLY=true
    fi
  fi
fi
if [ "$RELEASE_NOTE_TEXT_ONLY" = "true" ]; then
  echo "release note: only entry text changed -> fast run"
fi
if [ "$DOC_ONLY" = "true" ]; then
  echo "miniapp_mode=fast" >> "$GITHUB_OUTPUT"
elif [ "$CI_EVENT_NAME" != "pull_request" ] || { [ "$HAS_RELEASE_NOTE" = "true" ] && [ "$RELEASE_NOTE_TEXT_ONLY" != "true" ]; } || grep -qE '^(miniapp_preview/(src/(board_combat|skills_flow|turn_resolution|config_data|state_storage|cloud_api)\.js|integration\.test\.cjs)|\.gitattributes|\.github/workflows/checks\.yml|tests/_ci_filter\.sh|tests/_suite_split\.py)$' <<< "$FILES"; then
  echo "miniapp_mode=full" >> "$GITHUB_OUTPUT"
else
  echo "miniapp_mode=fast" >> "$GITHUB_OUTPUT"
fi

# ExpertLab проверяется отдельно. Любой другой неизвестный путь по-прежнему включает ядро.
# DOC_ONLY выше шире этого паттерна (любой .md на любом пути) и имеет приоритет.
if [ "$DOC_ONLY" = "true" ]; then
  echo "python_core=false" >> "$GITHUB_OUTPUT"
elif [ -n "$FILES" ] && grep -qvE '^(expertlab/|\.github/workflows/expertlab(-status|-verify)?\.yml$|\.gitignore$|miniapp_preview/|lunapark-raid-magitech\.html$|raid-manifest\.json$|android/|\.github/workflows/android-apk\.yml$|[^/]+\.[mM][dD]$|docs/|tests/README\.[mM][dD]$)' <<< "$FILES"; then
  echo "python_core=true" >> "$GITHUB_OUTPUT"
else
  echo "python_core=false" >> "$GITHUB_OUTPUT"
fi

# Тесты студии делятся на fast и full. Две общие точки входа
# (requirements.txt и app_setup.py) анализируются по обоим снимкам:
# строго известные RAID-only правки не запускают чужие тесты.
# Неизвестные изменения и ошибки анализа возвращают обычные правила:
# зависимости — full; app_setup — fast на PR и full на push в main.
if [ "$CI_EVENT_NAME" = "pull_request" ]; then
  STUDIO_MODE=$(PYTHONPATH=. python3 -m tests._suite_split studio-mode --pr --base "$BASE_SHA" --head "$HEAD_SHA" <<< "$FILES") || STUDIO_MODE=full
else
  STUDIO_MODE=$(PYTHONPATH=. python3 -m tests._suite_split studio-mode --base "$BASE_SHA" --head "$HEAD_SHA" <<< "$FILES") || STUDIO_MODE=full
fi
case "$STUDIO_MODE" in none|fast|full) ;; *) STUDIO_MODE=full ;; esac
echo "python_studio_mode=$STUDIO_MODE" >> "$GITHUB_OUTPUT"
if [ "$STUDIO_MODE" = "none" ]; then
  echo "python_studio=false" >> "$GITHUB_OUTPUT"
else
  echo "python_studio=true" >> "$GITHUB_OUTPUT"
fi
# An isolated RAID job still shares the scheduler with studio. Run the two
# existing scheduler checks in the core job when the studio job is skipped.
if [ "$STUDIO_MODE" = "none" ] && grep -qxF 'app_setup.py' <<< "$FILES"; then
  echo "python_scheduler_smoke=true" >> "$GITHUB_OUTPUT"
else
  echo "python_scheduler_smoke=false" >> "$GITHUB_OUTPUT"
fi
