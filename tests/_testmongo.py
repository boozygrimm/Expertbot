"""Тесты на настоящей MongoDB вместо mongomock-motor (миграция 2026-12-21).

Адрес тестовой базы: TEST_MONGO_URI (default mongodb://127.0.0.1:27017).
Доступность: TEST_MONGO_FAKE=1 (локальная имитация pymongo-async формы,
см. план в docs/PYMONGO_ASYNC_MIGRATION_PLAN.md) или TCP-доступность сервера.

Каждое создание даёт уникальную временную БД testdb_<pid>_<n> — изоляция
между тестами. Чистка остатков после падений — в tests/conftest.py
(только настоящий режим, не fake).

ВАЖНО про event loop: AsyncMongoClient привязывается к loop первого
использования. Создавай клиент на тест (как раньше подделку) и не шариь
один клиент между тестами с разными loop (IsolatedAsyncioTestCase и
pytest-asyncio function-scope создают loop на тест).
"""
from __future__ import annotations

import itertools
import os
import socket
import unittest
from urllib.parse import urlparse

from pymongo import AsyncMongoClient

TEST_MONGO_URI = os.environ.get("TEST_MONGO_URI", "mongodb://127.0.0.1:27017")
_counter = itertools.count()


def _tcp_reachable(uri: str, timeout: float = 0.3) -> bool:
    try:
        parsed = urlparse(uri)
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or 27017
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


FAKE_MODE = os.environ.get("TEST_MONGO_FAKE") == "1"
AVAILABLE = FAKE_MODE or _tcp_reachable(TEST_MONGO_URI)


def _require() -> None:
    if not AVAILABLE:
        raise unittest.SkipTest(
            "нужна тестовая MongoDB: задай TEST_MONGO_URI или подними локальную базу"
        )


def unique_db_name(prefix: str = "testdb") -> str:
    return f"{prefix}_{os.getpid()}_{next(_counter)}"


def make_test_client() -> AsyncMongoClient:
    """Новый клиент на тест; без доступной базы — SkipTest вместо таймаута."""
    _require()
    return AsyncMongoClient(TEST_MONGO_URI, serverSelectionTimeoutMS=10000)


def make_test_db(db_name: str | None = None):
    """База с уникальным временным именем; клиент живёт, пока жив объект базы."""
    client = make_test_client()
    return client[db_name or unique_db_name()]
