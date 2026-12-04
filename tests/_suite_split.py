"""Единые правила разбиения Python-тестов на core, studio_fast и studio_video.

Используется одновременно:
- в `tests/conftest.py` для автоматической простановки маркера `@pytest.mark.video_slow`;
- в `.github/workflows/checks.yml` для выбора набора тестов и режима `fast` / `full`
  на PR без дублирования списков файлов в YAML.
"""
from __future__ import annotations

import argparse
import ast
import re
import sys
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
    r"app_setup\.py$|main\.py$|requirements.*\.txt$|pyproject\.toml$|\.github/workflows/checks\.yml$|"
    r"tests/(_suite_split|conftest)\.py$)"
)

FULL_VIDEO_TRIGGER_RE = re.compile(
    r"^(video_prototype/|design/|bender_(?!queue\.py$|worker_client\.py$).*\.py$|"
    r"news_prototype/(media_tools|news_image_codec)\.py$|"
    r"requirements.*\.txt$|pyproject\.toml$|\.github/workflows/checks\.yml$|"
    r"tests/(_suite_split|conftest)\.py$)"
)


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


def studio_mode_for_changes(changed_files: list[str], *, is_pull_request: bool, root: Path = ROOT) -> str:
    """Определить режим запуска `pytest-studio`: `'none'`, `'fast'` или `'full'`."""
    cleaned = [line.strip().replace("\\", "/") for line in changed_files if line.strip()]
    if not cleaned:
        return "none"
    if cleaned == ["ALL"]:
        return "full"

    studio_touched = False
    video_touched = False

    for rel in cleaned:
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

    args = parser.parse_args(argv)
    if args.cmd == "list":
        for path in list_test_files(args.bucket, ROOT):
            print(path.relative_to(ROOT).as_posix())
        return 0
    if args.cmd == "studio-mode":
        lines = sys.stdin.read().splitlines()
        print(studio_mode_for_changes(lines, is_pull_request=args.pr, root=ROOT))
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
