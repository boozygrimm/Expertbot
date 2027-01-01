"""Единые правила разбиения Python-тестов на core, studio_fast и studio_video.

Используется одновременно:
- в `tests/conftest.py` для автоматической простановки маркера `@pytest.mark.video_slow`;
- в `.github/workflows/checks.yml` для выбора набора тестов и режима `fast` / `full`
  на PR без дублирования списков файлов в YAML.
"""
from __future__ import annotations

import argparse
import ast
import os
import re
import subprocess
import sys
import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

STUDIO_RE = re.compile(
    r"\b(news_prototype|video_prototype|bender_queue|bender_worker_client|bulletin_|design/)"
)
VIDEO_PKG_PREFIXES = ("video_prototype", "imageio_ffmpeg")
RENDER_TOP_IMPORTS = frozenset({"imageio_ffmpeg", "video_prototype", "wave", "PIL", "subprocess"})

# Модули news_prototype, использующие PIL/subprocess только для быстрых служебных
# операций (миниатюры, очереди, поиск путей), а не покадровый рендер.
LIGHTWEIGHT_NEWS_MODULES = frozenset({
    "image_focus",
    "media_tools",
    "news_image_codec",
    "news_queue",
    "news_worker_client",
    "owner_trial",
    "telegram_video_source_probe",
})

# Модули news_prototype, запускающие рендер/сборку медиа опосредованно через соседние модули.
EXTRA_HEAVY_NEWS_MODULES = frozenset({
    "bulletin_manual_media",
    "live_trial",
    "story_studio_video",
    "story_video",
    "ticker_trial",
})

# Быстрые тесты панелей/контрактов/очереди, которые импортируют только валидацию
# схемы или HTTP-маршрутизацию воркера без реального FFmpeg-рендера.
FAST_TEST_OVERRIDES = frozenset({
    "test_bulletin_foundation.py",
    "test_bulletin_queue.py",
    "test_news_image_vision.py",
    "test_owner_bulletin_direct_panel.py",
    "test_owner_bulletin_panel.py",
    "test_owner_bulletin_video_review.py",
})

STUDIO_TRIGGER_RE = re.compile(
    r"^(news_prototype/|video_prototype/|design/|bender_.*\.py$|"
    r"handlers/(.*news.*|.*bulletin.*|owner_control_panel|owner_tools_panel|general_news_panel)\.py$|"
    r"app_setup\.py$|main\.py$|requirements.*\.txt$|pyproject\.toml$|\.gitattributes$|\.github/workflows/checks\.yml$|"
    r"tests/(_suite_split|_worker_test_utils|conftest)\.py$|tests/_ci_filter\.sh$)"
)

FULL_VIDEO_TRIGGER_RE = re.compile(
    r"^(video_prototype/|design/|bender_(?!queue\.py$|worker_client\.py$).*\.py$|"
    r"news_prototype/(media_tools|news_image_codec)\.py$|"
    r"requirements.*\.txt$|pyproject\.toml$|\.gitattributes$|\.github/workflows/checks\.yml$|"
    r"tests/(_suite_split|_worker_test_utils|conftest)\.py$|tests/_ci_filter\.sh$)"
)

# This exact pinned distribution has no declared dependencies and is used only
# by the RAID simulator. Unknown versions, other packages, pip options and
# reordered shared requirements deliberately keep the full studio suite.
RAID_ONLY_REQUIREMENTS = frozenset({"quickjs-ng==0.18.0.2"})
COMMIT_RE = re.compile(r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$")


def _fingerprint(code: str) -> str:
    return ast.dump(ast.parse(textwrap.dedent(code)).body[0], include_attributes=False)


# Only these exact job bodies and registrations are known to be isolated from
# the studio scheduler. Any other app_setup.py change keeps the normal routing.
# The signatures are intentionally explicit: a changed job or scheduler
# option needs review instead of being silently declared unrelated.
RAID_SCHEDULER_JOBS = {
    "update_raid_leaderboard": (
        _fingerprint('''
            async def update_raid_leaderboard():
                """Keep all six RAID categories current even when nobody opens the top."""
                try:
                    from database import db
                    from raid_leaderboard_rivals import ensure_all_categories
                    await ensure_all_categories(db)
                except Exception:
                    logging.exception('Не удалось обновить общий рейтинг RAID')
        '''),
        _fingerprint('''
            scheduler.add_job(update_raid_leaderboard, 'interval', minutes=15, max_instances=1,
                              coalesce=True, next_run_time=get_msk_now())
        '''),
    ),
    "update_raid_daily_leaderboard": (
        _fingerprint('''
            async def update_raid_daily_leaderboard():
                """Keep the Daily Contract current without running gameplay on HTTP requests."""
                try:
                    from database import db
                    from raid_daily_rivals import ensure_daily_schedule
                    await ensure_daily_schedule(db)
                except Exception:
                    logging.exception('Не удалось обновить дневной рейтинг RAID')
        '''),
        _fingerprint('''
            scheduler.add_job(update_raid_daily_leaderboard, 'interval', minutes=15, max_instances=1,
                              coalesce=True, next_run_time=get_msk_now())
        '''),
    ),
}


def _git_output(root: Path, *args: str) -> bytes | None:
    try:
        return subprocess.run(
            ["git", *args], cwd=root, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True,
        ).stdout
    except (OSError, subprocess.CalledProcessError):
        return None


def _is_commit(value: str | None) -> bool:
    return bool(value and COMMIT_RE.fullmatch(value) and set(value) != {"0"})


def resolve_diff_base(event: str, head: str, *, base_ref: str = "", before: str = "", root: Path = ROOT) -> str | None:
    """Return the PR merge-base or the push's previous commit; never guess."""
    if not _is_commit(head):
        return None
    if event == "pull_request":
        if not _is_commit(base_ref):
            return None
        raw = _git_output(root, "merge-base", base_ref, head)
        value = raw.decode("ascii", "replace").strip() if raw is not None else ""
        return value if _is_commit(value) else None
    if event == "push" and _is_commit(before):
        if _git_output(root, "cat-file", "-e", f"{before}^{{commit}}") is not None:
            return before
    return None


def changed_files_for_revisions(base: str, head: str, root: Path = ROOT) -> list[str]:
    """Include both sides of renames; ambiguous/unavailable diffs run everything."""
    if not _is_commit(base) or not _is_commit(head):
        return ["ALL"]
    raw = _git_output(root, "diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", base, head, "--")
    if raw is None:
        return ["ALL"]
    paths = [os.fsdecode(part) for part in raw.split(b"\0") if part]
    # The workflow passes paths as newline-separated text. Do not let unusual
    # filenames change its meaning or be normalized into a different path.
    if any(path != path.strip() or any(c in path for c in "\r\n\\") for path in paths):
        return ["ALL"]
    return paths


def _file_at_revision(root: Path, revision: str | None, path: str) -> tuple[bytes, str] | None:
    if not _is_commit(revision):
        return None
    entry = _git_output(root, "ls-tree", "-z", "--full-tree", revision, "--", path)
    if not entry or not entry.endswith(b"\0"):
        return None
    try:
        header, name = entry[:-1].split(b"\t", 1)
        mode, kind, _ = header.split(b" ")
    except ValueError:
        return None
    # A symlink/submodule or a mode change can change the real file used by CI.
    if name != os.fsencode(path) or kind != b"blob" or mode not in (b"100644", b"100755"):
        return None
    raw = _git_output(root, "show", f"{revision}:{path}")
    if raw is None:
        return None
    try:
        return mode, raw.decode("utf-8")
    except UnicodeDecodeError:
        return None


def _requirements_are_raid_only(before: str, after: str) -> bool:
    # Pip joins continuations before processing comments, and also recognizes
    # BOMs/encoding cookies in comments. Do not infer effects in such files.
    for content in (before, after):
        lines = content.splitlines()
        if (content.startswith("\ufeff") or any(line.rstrip().endswith("\\") for line in lines)
                or any(line.startswith("#") and re.search(r"coding[:=]\s*[-\w.]+", line) for line in lines[:2])):
            return False

    def effective_lines(content: str) -> list[str]:
        lines = (line.strip() for line in content.splitlines())
        return [line for line in lines if line and not line.startswith("#")]

    old, new = effective_lines(before), effective_lines(after)
    if any(old.count(line) > 1 or new.count(line) > 1 for line in RAID_ONLY_REQUIREMENTS):
        return False
    # Like the scheduler exemption, ignore only additions/removals. Moving an
    # existing requirement around shared options is not assumed harmless.
    ignored = {line for line in RAID_ONLY_REQUIREMENTS if (line in old) != (line in new)}
    return [line for line in old if line not in ignored] == [line for line in new if line not in ignored]


def _read_setup(source: str) -> tuple[ast.Module, set[str]] | None:
    try:
        # Importing a Python file honors its encoding cookie; parsing a str
        # would silently ignore one and could hide a real runtime change.
        tree = ast.parse(source.encode("utf-8"))
    except (SyntaxError, ValueError, RecursionError):
        return None
    definitions = {name: 0 for name in RAID_SCHEDULER_JOBS}
    registrations = {name: 0 for name in RAID_SCHEDULER_JOBS}
    scheduler_defs = 0
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and node.name in RAID_SCHEDULER_JOBS:
            if not isinstance(node, ast.AsyncFunctionDef):
                return None
            definitions[node.name] += 1
            if ast.dump(node, include_attributes=False) != RAID_SCHEDULER_JOBS[node.name][0]:
                return None
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == "create_scheduler":
            scheduler_defs += 1
            for statement in node.body:
                fingerprint = ast.dump(statement, include_attributes=False)
                job = next((name for name, (_, call) in RAID_SCHEDULER_JOBS.items() if fingerprint == call), None)
                if job:
                    registrations[job] += 1
    if scheduler_defs != 1 or any(definitions[name] != registrations[name] or definitions[name] > 1
                                  for name in RAID_SCHEDULER_JOBS):
        return None
    return tree, {name for name, count in definitions.items() if count}


def _dump_without_raid_jobs(tree: ast.Module, ignored: set[str]) -> str | None:
    remaining = []
    calls = {RAID_SCHEDULER_JOBS[name][1] for name in ignored}
    for node in tree.body:
        if isinstance(node, ast.AsyncFunctionDef) and node.name in ignored:
            continue
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == "create_scheduler":
            node.body = [statement for statement in node.body if ast.dump(statement, include_attributes=False) not in calls]
        remaining.append(node)
    tree.body = remaining
    # A shared function, alias or dynamic lookup of the same name makes the
    # change non-isolated, even if the removed job itself matches exactly.
    for node in ast.walk(tree):
        if (isinstance(node, ast.Name) and node.id in ignored
                or isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and node.name in ignored
                or isinstance(node, ast.alias) and (node.asname or node.name.split('.')[0]) in ignored
                or isinstance(node, ast.Constant) and isinstance(node.value, str)
                and any(name in node.value for name in ignored)):
            return None
    return ast.dump(tree, include_attributes=False)


def _setup_without_raid_jobs(source: str) -> str | None:
    setup = _read_setup(source)
    return _dump_without_raid_jobs(setup[0], setup[1]) if setup is not None else None


def _is_raid_only_change(path: str, base: str | None, head: str | None, root: Path) -> bool:
    if path not in ("requirements.txt", "app_setup.py"):
        return False
    old_file, new_file = _file_at_revision(root, base, path), _file_at_revision(root, head, path)
    if old_file is None or new_file is None or old_file[0] != new_file[0]:
        return False
    before, after = old_file[1], new_file[1]
    if path == "requirements.txt":
        return _requirements_are_raid_only(before, after)
    old_setup, new_setup = _read_setup(before), _read_setup(after)
    if old_setup is None or new_setup is None:
        return False
    # Ignore only job additions/removals. An existing job moved across shared
    # scheduler statements is still a shared change and gets the normal tests.
    ignored = old_setup[1] ^ new_setup[1]
    old_view = _dump_without_raid_jobs(old_setup[0], ignored)
    new_view = _dump_without_raid_jobs(new_setup[0], ignored)
    return old_view is not None and old_view == new_view


def _snowball_string_values(node: ast.expr) -> list[str] | None:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return [node.value]
    if isinstance(node, (ast.Tuple, ast.List)) and node.elts and all(
            isinstance(item, ast.Constant) and isinstance(item.value, str) for item in node.elts):
        return [item.value for item in node.elts]
    return None


def _is_snowball_action_test(test: ast.expr) -> bool:
    """True только для `action == 'snowball_*'` и `name in ('snowball_*', ...)`."""
    if not isinstance(test, ast.Compare) or len(test.ops) != 1 or len(test.comparators) != 1:
        return False
    if isinstance(test.ops[0], ast.Eq):
        values = _snowball_string_values(test.left)
        subject = test.comparators[0]
        if values is None:
            values, subject = _snowball_string_values(test.comparators[0]), test.left
        return (values is not None and all(value.startswith('snowball') for value in values)
                and isinstance(subject, (ast.Name, ast.Attribute)))
    if isinstance(test.ops[0], ast.In):
        values = _snowball_string_values(test.comparators[0])
        return (values is not None and all(value.startswith('snowball') for value in values)
                and isinstance(test.left, (ast.Name, ast.Attribute)))
    return False


def _owner_tools_without_snowball_branches(source: str) -> tuple[str, int] | None:
    try:
        tree = ast.parse(source.encode("utf-8"))
    except (SyntaxError, ValueError, RecursionError):
        return None
    found = 0
    for node in ast.walk(tree):
        if isinstance(node, ast.If) and _is_snowball_action_test(node.test):
            node.body = [ast.Pass()]
            found += 1
    return ast.dump(tree, include_attributes=False), found


def _is_snowball_only_owner_tools_change(path: str, base: str | None, head: str | None, root: Path) -> bool:
    # handlers/owner_tools_panel.py целиком под STUDIO_TRIGGER_RE (новостные
    # ветки), но студийные тесты снежковые ветки не покрывают — их гоняет
    # core. Изоляцию доказываем по снапшотам: вне снежковых веток AST обязан
    # совпасть байт-в-байт (как в RAID-only исключении выше).
    if path != "handlers/owner_tools_panel.py":
        return False
    old_file, new_file = _file_at_revision(root, base, path), _file_at_revision(root, head, path)
    if old_file is None or new_file is None or old_file[0] != new_file[0]:
        return False
    before = _owner_tools_without_snowball_branches(old_file[1])
    after = _owner_tools_without_snowball_branches(new_file[1])
    return before is not None and after is not None and before == after and before[1] > 0


# Задачи app_setup вне студии: снежковая очистка/сезоны и общая cron-проверка
# чатов. RAID-задачи сюда не входят — у них свой строгий фингерпринт-путь выше.
NON_STUDIO_SETUP_JOBS = frozenset({
    "purge_snowball_old_seasons",
    "cleanup_snowball_messages",
    "check_cron_time",
})


def _setup_without_non_studio_jobs(source: str) -> tuple[str, int] | None:
    try:
        tree = ast.parse(source.encode("utf-8"))
    except (SyntaxError, ValueError, RecursionError):
        return None
    removed = {node.name for node in tree.body
               if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
               and node.name in NON_STUDIO_SETUP_JOBS}
    if not removed:
        return ast.dump(tree, include_attributes=False), 0

    class _DropNonStudio(ast.NodeTransformer):
        def visit_FunctionDef(self, node):
            return None if node.name in removed else self.generic_visit(node)

        visit_AsyncFunctionDef = visit_FunctionDef

        def visit_Expr(self, node):
            value = node.value
            if (isinstance(value, ast.Call) and isinstance(value.func, ast.Attribute)
                    and value.func.attr == "add_job" and value.args
                    and isinstance(value.args[0], ast.Name) and value.args[0].id in removed):
                return None
            return self.generic_visit(node)

    tree = _DropNonStudio().visit(tree)
    # Остальные ссылки на удалённые задачи — не изолированная правка.
    for node in ast.walk(tree):
        if isinstance(node, ast.Name) and node.id in removed:
            return None
        if isinstance(node, ast.Constant) and isinstance(node.value, str) \
                and any(name in node.value for name in removed):
            return None
    return ast.dump(tree, include_attributes=False), len(removed)


def _is_non_studio_setup_change(path: str, base: str | None, head: str | None, root: Path) -> bool:
    if path != "app_setup.py":
        return False
    old_file, new_file = _file_at_revision(root, base, path), _file_at_revision(root, head, path)
    if old_file is None or new_file is None or old_file[0] != new_file[0]:
        return False
    before = _setup_without_non_studio_jobs(old_file[1])
    after = _setup_without_non_studio_jobs(new_file[1])
    return before is not None and after is not None and before[0] == after[0]


def _direct_top_imports(path: Path) -> set[str]:
    try:
        tree = ast.parse(path.read_text(encoding="utf-8", errors="ignore"))
    except SyntaxError:
        return set()
    result: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                result.add(alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom) and node.module:
            result.add(node.module.split(".")[0])
    return result


def is_heavy_news_module(stem: str, root: Path = ROOT) -> bool:
    if stem in LIGHTWEIGHT_NEWS_MODULES:
        return False
    if stem in EXTRA_HEAVY_NEWS_MODULES:
        return True
    candidate = root / "news_prototype" / f"{stem}.py"
    if not candidate.exists():
        return True
    return bool(_direct_top_imports(candidate) & RENDER_TOP_IMPORTS)


def classify_test_file(path: Path, root: Path = ROOT) -> str:
    """Вернуть ровно одну корзину: `'core'`, `'studio_fast'` или `'studio_video'`."""
    if path.name in ("test_documentation.py", "test_suite_split.py"):
        return "core"
    text = path.read_text(encoding="utf-8", errors="ignore")
    if not STUDIO_RE.search(text):
        return "core"
    if path.name in FAST_TEST_OVERRIDES:
        return "studio_fast"
    try:
        tree = ast.parse(text)
    except SyntaxError:
        return "studio_video"
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                name = alias.name
                if name.startswith(VIDEO_PKG_PREFIXES):
                    return "studio_video"
                if name.startswith("news_prototype.") and is_heavy_news_module(name.split(".")[1], root):
                    return "studio_video"
        elif isinstance(node, ast.ImportFrom) and node.module:
            mod = node.module
            if mod.startswith(VIDEO_PKG_PREFIXES):
                return "studio_video"
            if mod == "news_prototype" and any(is_heavy_news_module(a.name, root) for a in node.names):
                return "studio_video"
            if mod.startswith("news_prototype.") and is_heavy_news_module(mod.split(".")[1], root):
                return "studio_video"
    return "studio_fast"


def list_test_files(bucket: str, root: Path = ROOT) -> list[Path]:
    all_files = sorted((root / "tests").glob("test_*.py"))
    if bucket == "core":
        return [p for p in all_files if classify_test_file(p, root) == "core"]
    if bucket == "studio_fast":
        return [p for p in all_files if classify_test_file(p, root) == "studio_fast"]
    if bucket == "studio_video":
        return [p for p in all_files if classify_test_file(p, root) == "studio_video"]
    if bucket == "studio_all":
        return [p for p in all_files if classify_test_file(p, root) in ("studio_fast", "studio_video")]
    raise ValueError(f"Unknown test bucket: {bucket}")


def _is_doc_or_design_asset(rel: str) -> bool:
    """Документация или бинарный ассет под design/ (арт-превью ивентов)."""
    lowered = rel.lower()
    if lowered.endswith(".md"):
        return True
    return lowered.startswith("design/") and lowered.endswith(
        (".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg")
    )


def studio_mode_for_changes(
    changed_files: list[str], *, is_pull_request: bool, root: Path = ROOT,
    base: str | None = None, head: str | None = None,
) -> str:
    """Определить режим запуска `pytest-studio`: `'none'`, `'fast'` или `'full'`.

    RAID-only, snowball-only and non-studio-setup exemptions require both
    commit snapshots.
    Missing/invalid inputs keep the existing conservative rules rather than
    skipping tests.
    """
    cleaned = [line.strip().replace("\\", "/") for line in changed_files if line.strip()]
    if not cleaned:
        return "none"
    if cleaned == ["ALL"]:
        return "full"
    # Чисто документационные изменения (только .md на любых путях, включая
    # design/ и miniapp_preview/event_template/) студию не трогают: иначе
    # design/*.md попадал под STUDIO_TRIGGER_RE и гонял студийный набор.
    # Картинки под design/ (арт-ассеты и превью спрайтов ивентов) — тоже не
    # студия: бинарные ассеты не меняют поведение, а их присутствие ломало
    # проверку «только .md», и любой арт-PR гонял полный студийный набор.
    if all(_is_doc_or_design_asset(rel) for rel in cleaned):
        return "none"

    studio_touched = False
    video_touched = False

    for rel in cleaned:
        if (_is_raid_only_change(rel, base, head, root)
                or _is_snowball_only_owner_tools_change(rel, base, head, root)
                or _is_non_studio_setup_change(rel, base, head, root)):
            continue
        # general_editorial is in studio_video, including for mixed PRs and pilot fallback.
        if rel in {'news_prototype/editorial_meeting.py', 'news_prototype/editorial_worker.py'}:
            return 'full'
        if FULL_VIDEO_TRIGGER_RE.search(rel):
            studio_touched = True
            video_touched = True
            continue
        if rel.startswith("news_prototype/") and rel.endswith(".py"):
            studio_touched = True
            stem = Path(rel).stem
            direct_test = root / "tests" / f"test_{stem}.py"
            if is_heavy_news_module(stem, root) or (
                direct_test.exists() and classify_test_file(direct_test, root) == "studio_video"
            ):
                video_touched = True
            continue
        if STUDIO_TRIGGER_RE.search(rel):
            studio_touched = True
            continue
        path = Path(rel)
        if path.parts[:1] == ("tests",) and path.name.startswith("test_") and path.name.endswith(".py"):
            full_path = root / path
            if not full_path.exists():
                studio_touched = True
                video_touched = True
            else:
                kind = classify_test_file(full_path, root)
                if kind == "studio_video":
                    studio_touched = True
                    video_touched = True
                elif kind == "studio_fast":
                    studio_touched = True

    if not studio_touched:
        return "none"
    if not is_pull_request or video_touched:
        return "full"
    return "fast"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Test suite partitioning helper")
    sub = parser.add_subparsers(dest="cmd", required=True)

    list_cmd = sub.add_parser("list")
    list_cmd.add_argument("bucket", choices=("core", "studio_fast", "studio_video", "studio_all"))

    mode_cmd = sub.add_parser("studio-mode")
    mode_cmd.add_argument("--pr", action="store_true", help="Evaluate in pull_request mode")
    mode_cmd.add_argument("--base", default="", help="Full base commit hash (for safe RAID-only exemptions)")
    mode_cmd.add_argument("--head", default="", help="Full head commit hash")

    base_cmd = sub.add_parser("diff-base")
    base_cmd.add_argument("--event", required=True)
    base_cmd.add_argument("--head", required=True)
    base_cmd.add_argument("--base-ref", default="")
    base_cmd.add_argument("--before", default="")

    files_cmd = sub.add_parser("changed-files")
    files_cmd.add_argument("--base", required=True)
    files_cmd.add_argument("--head", required=True)

    args = parser.parse_args(argv)
    if args.cmd == "list":
        for path in list_test_files(args.bucket, ROOT):
            print(path.relative_to(ROOT).as_posix())
        return 0
    if args.cmd == "studio-mode":
        lines = sys.stdin.read().splitlines()
        print(studio_mode_for_changes(lines, is_pull_request=args.pr, root=ROOT, base=args.base, head=args.head))
        return 0
    if args.cmd == "diff-base":
        print(resolve_diff_base(args.event, args.head, base_ref=args.base_ref, before=args.before, root=ROOT) or "")
        return 0
    if args.cmd == "changed-files":
        print("\n".join(changed_files_for_revisions(args.base, args.head, root=ROOT)))
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
