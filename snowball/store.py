"""«Снежки» — тонкая Mongo-оболочка (PyMongo Async): doc I/O и индексы, без игровой логики.

Правила — docs/SNOWBALL_GAME_PROTOCOL.md (§2, §3, §5, §10–§12).
Коллекции: `snowball_profiles`, `snowball_chat_participants`, `snowball_journal`,
`snowball_command_keys`, `snowball_language_preferences`, `snowball_pending_deletes` (очередь автоочистки ответов и команд,
`cleanup.py`), `snowball_boycotts` (глобальный список исключённых из игры
админской `/бойкот`; не сезонный — переживает сброс 1 мая);
префикс `snowball_`, с RAID не пересекаются.

Время в документах — секунды эпохи UTC (float), как в ядре. Для TTL-индекса
ключей идемпотентности (86400 с, протокол §12) дополнительно пишется поле
`expires_at` типа Date: MongoDB TTL работает только с датами — тот же приём,
что у `raid_auth_nonces` (`expireAfterSeconds=0` по `expires_at`).

Модуль не содержит правил игры (исходы, награды, заморозка) — только чтение и
запись документов. Сервисный слой (Этап C) вызывает ядро и `SnowballStore`.
"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Iterable, Sequence

from pymongo.errors import DuplicateKeyError

from .models import Profile
from .languages import STORED_UI_LANGUAGES

PROFILES = 'snowball_profiles'
PARTICIPANTS = 'snowball_chat_participants'
JOURNAL = 'snowball_journal'
COMMAND_KEYS = 'snowball_command_keys'
PENDING_DELETES = 'snowball_pending_deletes'
HINT_SEEN = 'snowball_hint_seen'
LANGUAGE_PREFERENCES = 'snowball_language_preferences'
BOYCOTTS = 'snowball_boycotts'

COMMAND_KEY_TTL_SECONDS = 86400  # технический TTL ключей идемпотентности (§10)

_UNSET = object()


def _utc_from_ts(ts: float) -> datetime:
    return datetime.fromtimestamp(float(ts), tz=timezone.utc)


def _valid_user_id(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def _unwrap_database(db: Any) -> Any:
    """Достать motor/mongomock-базу из обёртки `database.Database`.

    `database.Database` хранит базу в `db.db`, но сам не поддерживает `db[name]`;
    motor-база и mongomock-база поддерживают. Поэтому обёртка разворачивается,
    а сама база остаётся как есть.
    """
    if hasattr(db, '__getitem__'):
        return db
    inner = getattr(db, 'db', None)
    if inner is not None and hasattr(inner, '__getitem__'):
        return inner
    return db


class SnowballStore:
    """Адаптер коллекций «Снежков» над переданной базой motor/mongomock.

    `db` — база (например `database.db` или `AsyncMongoMockClient().test`).
    Игровых решений здесь нет: только документы, индексы и запросы.
    """

    def __init__(self, db: Any, *, messages: Any = None):
        db = _unwrap_database(db)
        self.db = db
        self.profiles = db[PROFILES]
        self.participants = db[PARTICIPANTS]
        self.journal = db[JOURNAL]
        self.command_keys = db[COMMAND_KEYS]
        self.pending_deletes = db[PENDING_DELETES]
        self.hint_seen = db[HINT_SEEN]
        self.language_preferences = db[LANGUAGE_PREFERENCES]
        self.boycotts = db[BOYCOTTS]
        # История сообщений бота (`messages`) — только чтение: резолв @username
        # и пул целей «в чат N» (Этап D). Коллекция не принадлежит «Снежкам».
        self.messages = messages if messages is not None else db['messages']

    # ------------------------------------------------------------------
    # Индексы (§12)
    # ------------------------------------------------------------------

    async def ensure_indexes(self) -> None:
        """Создать индексы протокола (§12). Идемпотентно: повторный вызов безопасен."""
        # snowball_profiles
        await self.profiles.create_index(
            [('tg_id', 1), ('season_id', 1)], unique=True, name='tg_season_unique')
        await self.profiles.create_index(
            [('season_id', 1), ('seasonal_xp', -1)], name='season_xp_desc')
        await self.profiles.create_index(
            [('season_id', 1), ('frozen_until', 1)], name='season_frozen_until')
        # snowball_chat_participants
        await self.participants.create_index(
            [('tg_id', 1), ('chat_id', 1), ('season_id', 1)], unique=True,
            name='tg_chat_season_unique')
        await self.participants.create_index(
            [('season_id', 1), ('chat_id', 1), ('last_interaction_at', -1)],
            name='season_chat_activity')
        # snowball_journal
        await self.journal.create_index(
            [('season_id', 1), ('chat_id', 1), ('created_at', -1)],
            name='season_chat_history')
        await self.journal.create_index(
            [('season_id', 1), ('caster_tg_id', 1), ('target_tg_id', 1)],
            name='season_caster_target')
        # Подсказки хранятся только до сезонной очистки.
        await self.hint_seen.create_index([('season_id', 1)], name='hint_season')
        # snowball_command_keys
        await self.command_keys.create_index(
            [('command_key', 1)], unique=True, name='command_key_unique')
        # TTL по полю expires_at (Date): expireAfterSeconds=0 → удаление в момент
        # expires_at = created_at + 24 ч (как raid_auth_nonces в RAID).
        await self.command_keys.create_index(
            [('expires_at', 1)], expireAfterSeconds=0, name='command_key_ttl')
        # snowball_pending_deletes (автоочистка ответов и команд, cleanup.py):
        # delete_at — выборка просроченных; expires_at — страховочный TTL.
        await self.pending_deletes.create_index(
            [('delete_at', 1)], name='pending_delete_due')
        await self.pending_deletes.create_index(
            [('expires_at', 1)], expireAfterSeconds=0, name='pending_delete_ttl')
        # snowball_boycotts: один документ на исключённого игрока (_id = tg_id).
        await self.boycotts.create_index([('tg_id', 1)], unique=True, name='boycott_tg_unique')

    # ------------------------------------------------------------------
    # Профили
    # ------------------------------------------------------------------

    async def get_profile(self, tg_id: int, season_id: int) -> Profile | None:
        document = await self.profiles.find_one(
            {'tg_id': int(tg_id), 'season_id': int(season_id)})
        return Profile.from_document(document) if document else None

    async def get_latest_profile(self, tg_id: int) -> Profile | None:
        """Самый свежий сезонный профиль игрока (для переноса `language`)."""
        document = await self.profiles.find_one(
            {'tg_id': int(tg_id)}, sort=[('season_id', -1)])
        return Profile.from_document(document) if document else None

    async def get_language(self, tg_id: int) -> str | None:
        """Выбранный язык, с fallback на старый сезонный профиль (протокол §3)."""
        preference = await self.language_preferences.find_one({'_id': int(tg_id)})
        if preference and preference.get('language') in STORED_UI_LANGUAGES:
            return preference['language']
        document = await self.profiles.find_one(
            {'tg_id': int(tg_id)}, {'language': 1},
            sort=[('season_id', -1)])
        if not document:
            return None
        language = document.get('language')
        return language if language in STORED_UI_LANGUAGES else None

    async def ensure_language_preference(self, tg_id: int, language: str) -> None:
        """До изменения профиля сохранить исходный выбор, не трогая существующий."""
        if language not in STORED_UI_LANGUAGES or not _valid_user_id(tg_id):
            raise ValueError('invalid language preference')
        try:
            await self.language_preferences.update_one(
                {'_id': int(tg_id)}, {'$setOnInsert': {'language': language}}, upsert=True)
        except DuplicateKeyError:
            # Параллельный выбор уже создал настройку; его нельзя затирать.
            pass

    async def save_language_preference(self, tg_id: int, language: str, *, now: float) -> None:
        """Явный выбор языка независимо от сезонного игрового профиля."""
        if language not in STORED_UI_LANGUAGES or not _valid_user_id(tg_id):
            raise ValueError('invalid language preference')
        await self.language_preferences.update_one(
            {'_id': int(tg_id)}, {'$set': {'language': language, 'updated_at': float(now)}},
            upsert=True)

    async def set_language(self, tg_id: int, language: str, *, now: float) -> bool:
        """Сохранить выбор даже без профиля; если профиль есть, обновить и его."""
        if language not in STORED_UI_LANGUAGES or not _valid_user_id(tg_id):
            return False
        original = await self.get_language(tg_id) or 'ru'
        await self.ensure_language_preference(tg_id, original)
        latest = await self.profiles.find_one(
            {'tg_id': int(tg_id)}, {'season_id': 1}, sort=[('season_id', -1)])
        if latest:
            await self.profiles.update_one(
                {'tg_id': int(tg_id), 'season_id': int(latest['season_id'])},
                {'$set': {'language': language, 'updated_at': float(now)},
                 '$inc': {'revision': 1}})
        await self.save_language_preference(tg_id, language, now=now)
        return True

    async def _preserve_languages_before_purge(self, season_id: int) -> None:
        """Перенести языки старых профилей до удаления; существующий выбор важнее.

        Сканируем последние профили всех игроков по одному, без загрузки базы в
        память. При ошибке очистка прерывается, а при повторе upsert идемпотентен.
        """
        if not await self.profiles.find_one({'season_id': {'$lt': int(season_id)}}, {'_id': 1}):
            return
        previous = None
        cursor = self.profiles.find({}, {'tg_id': 1, 'season_id': 1, 'language': 1}).sort(
            [('tg_id', 1), ('season_id', -1)])
        async for doc in cursor:
            tg_id = doc.get('tg_id')
            if not _valid_user_id(tg_id) or tg_id == previous:
                continue
            previous = tg_id
            language = doc.get('language')
            if language not in STORED_UI_LANGUAGES:
                continue
            try:
                await self.language_preferences.update_one(
                    {'_id': tg_id}, {'$setOnInsert': {'language': language}}, upsert=True)
            except DuplicateKeyError:
                # Другой процесс одновременно сохранил предпочтение — оно важнее.
                pass

    async def insert_profile(self, profile: Profile, *, revision: int = 0) -> bool:
        """Вставить новый профиль; `False`, если (tg_id, season_id) уже занят.

        В документе хранится `revision` (0 при создании) — для CAS-обновлений
        `replace_profile_cas`; сам `Profile` ревизию не содержит.
        """
        document = profile.to_document()
        document['revision'] = int(revision)
        try:
            await self.profiles.insert_one(document)
        except DuplicateKeyError:
            return False
        return True

    async def save_profile(self, profile: Profile) -> None:
        """Полная запись профиля (replace_one с upsert) по ключу (tg_id, season_id).

        Не меняет `revision` (без upsert документ мог не иметь её): для
        конкурентных изменений использовать `replace_profile_cas`.
        """
        await self.profiles.replace_one(
            {'tg_id': int(profile.tg_id), 'season_id': int(profile.season_id)},
            profile.to_document(), upsert=True)

    async def get_profile_with_revision(self, tg_id: int, season_id: int
                                        ) -> tuple[Profile, int] | None:
        """Профиль вместе с текущей ревизией документа (для CAS)."""
        document = await self.profiles.find_one(
            {'tg_id': int(tg_id), 'season_id': int(season_id)})
        if not document:
            return None
        return Profile.from_document(document), int(document.get('revision', 0))

    async def replace_profile_cas(self, profile: Profile, expected_revision: int
                                  ) -> int | None:
        """Записать профиль, только если ревизия документа всё ещё `expected_revision`.

        Возвращает новую ревизию (`expected_revision + 1`) или `None`, если
        документ уже изменён кем-то другим (конкурентная команда). Документы без
        поля `revision` считаются ревизией 0.
        """
        document = profile.to_document()
        new_revision = int(expected_revision) + 1
        document['revision'] = new_revision
        key = {'tg_id': int(profile.tg_id), 'season_id': int(profile.season_id)}
        result = await self.profiles.replace_one(
            {**key, 'revision': int(expected_revision)}, document)
        if result.matched_count:
            return new_revision
        if int(expected_revision) == 0:
            result = await self.profiles.replace_one(
                {**key, 'revision': {'$exists': False}}, document)
            if result.matched_count:
                return new_revision
        return None

    async def list_season_profiles(self, season_id: int) -> list[Profile]:
        """Все профили сезона (известные игре игроки — для глобального «рандома»)."""
        documents = await self.profiles.find(
            {'season_id': int(season_id)}).to_list(None)
        return [Profile.from_document(doc) for doc in documents]

    async def list_season_profiles_with_revision(self, season_id: int
                                                 ) -> list[tuple[Profile, int]]:
        """Все профили сезона с ревизиями (для CAS при случайной цели)."""
        documents = await self.profiles.find(
            {'season_id': int(season_id)}).to_list(None)
        return [(Profile.from_document(doc), int(doc.get('revision', 0)))
                for doc in documents]

    async def get_profiles(self, tg_ids: Iterable[int], season_id: int) -> list[Profile]:
        states = await self.get_profiles_with_revision(tg_ids, season_id)
        return [profile for profile, _ in states]

    async def get_profiles_with_revision(self, tg_ids: Iterable[int], season_id: int
                                         ) -> list[tuple[Profile, int]]:
        """Профили по списку tg_id с ревизиями (для CAS над целью/участниками)."""
        ids = [int(tg_id) for tg_id in tg_ids]
        if not ids:
            return []
        documents = await self.profiles.find(
            {'tg_id': {'$in': ids}, 'season_id': int(season_id)}).to_list(None)
        return [(Profile.from_document(doc), int(doc.get('revision', 0)))
                for doc in documents]

    async def is_known_player(self, tg_id: int, season_id: int) -> bool:
        """Известен ли игрок игре в этом сезоне: профиль или запись участия (§5, §6 п.5)."""
        if await self.profiles.find_one(
                {'tg_id': int(tg_id), 'season_id': int(season_id)}, {'_id': 1}):
            return True
        return bool(await self.participants.find_one(
            {'tg_id': int(tg_id), 'season_id': int(season_id)}, {'_id': 1}))

    # ------------------------------------------------------------------
    # Бойкот: глобальный список исключённых из «Снежков» (решение владельца
    # 2026-12-21). Не сезонный: запись переживает смену сезона, профиль игрока
    # при этом не удаляется — снятие бойкота возвращает его в игру как был.
    # ------------------------------------------------------------------

    async def boycott_ids(self) -> set[int]:
        """Все tg_id в бойкоте (список короткий; читается на каждый бросок)."""
        documents = await self.boycotts.find({}, {'tg_id': 1}).to_list(None)
        return {int(doc['tg_id']) for doc in documents
                if _valid_user_id(doc.get('tg_id'))}

    async def is_boycotted(self, tg_id: int) -> bool:
        if not _valid_user_id(tg_id):
            return False
        return bool(await self.boycotts.find_one(
            {'tg_id': int(tg_id)}, {'_id': 1}))

    async def add_boycott(self, tg_id: int, *, added_by: int | None = None,
                            chat_id: int | None = None, username: str | None = None,
                            display_name: str | None = None,
                            now: float | None = None) -> bool:
        """Исключить игрока из «Снежков». `True` — запись создана (не было)."""
        if not _valid_user_id(tg_id):
            return False
        moment = float(now) if now is not None else None
        result = await self.boycotts.update_one(
            {'_id': int(tg_id)},
            {'$setOnInsert': {
                'tg_id': int(tg_id),
                'added_by': added_by,
                'chat_id': chat_id,
                'username': username,
                'display_name': display_name,
                'created_at': moment,
            }},
            upsert=True)
        return result.upserted_id is not None

    async def remove_boycott(self, tg_id: int) -> bool:
        """Снять бойкот. `True` — запись была и удалена."""
        if not _valid_user_id(tg_id):
            return False
        result = await self.boycotts.delete_one({'_id': int(tg_id)})
        return result.deleted_count > 0

    # ------------------------------------------------------------------
    # Поиск целей по истории сообщений (Этап D)
    # ------------------------------------------------------------------

    async def find_user_id_by_username(self, username: str, *, chat_id: int | None = None,
                                       season_id: int | None = None) -> int | None:
        """Найти Telegram ID игрока по `@username` (без учёта регистра).

        Bot API не умеет искать произвольные аккаунты по нику, поэтому источник —
        история сообщений бота (`messages`, TTL 180 дней; поля `username_lower`,
        `user_id`, `is_bot` пишет `ChatLoggerMiddleware`). Порядок: текущая
        беседа → профили сезона (`snowball_profiles.username`) → любая беседа.
        """
        cleaned = str(username or '').strip().lstrip('@').lower()
        if not cleaned:
            return None
        query: dict[str, Any] = {
            'username_lower': cleaned,
            'user_id': {'$gt': 0},
            'is_bot': {'$ne': True},
        }
        if chat_id is not None:
            found = await self.messages.find_one(
                {**query, 'chat_id': int(chat_id)}, {'user_id': 1})
            if found and _valid_user_id(found.get('user_id')):
                return int(found['user_id'])
        if season_id is not None:
            found = await self.profiles.find_one(
                {'season_id': int(season_id),
                 'username': {'$regex': f'^{re.escape(cleaned)}$', '$options': 'i'}},
                {'tg_id': 1})
            if found and _valid_user_id(found.get('tg_id')):
                return int(found['tg_id'])
        found = await self.messages.find_one(query, {'user_id': 1})
        if found and _valid_user_id(found.get('user_id')):
            return int(found['user_id'])
        return None

    async def chat_message_users(self, chat_id: int, *, limit: int = 1000
                                 ) -> list[dict[str, Any]]:
        """Авторы последних сообщений беседы (свежие первыми, без повторов и ботов).

        Пул целей `/снежок в чат N`: Telegram Bot API не отдаёт список участников
        группы, поэтому состав выборки — те, кого бот видел в истории беседы.
        """
        cursor = self.messages.find(
            {'chat_id': int(chat_id), 'user_id': {'$gt': 0}, 'is_bot': {'$ne': True}},
            {'user_id': 1, 'user_name': 1, 'username': 1},
        ).sort('createdAt', -1).limit(int(limit))
        users: dict[int, dict[str, Any]] = {}
        for document in await cursor.to_list(None):
            user_id = document.get('user_id')
            if not _valid_user_id(user_id) or int(user_id) in users:
                continue
            users[int(user_id)] = {
                'user_id': int(user_id),
                'display_name': document.get('user_name') or None,
                'username': document.get('username') or None,
            }
        return list(users.values())

    async def get_fortress_visible(self, tg_id: int, season_id: int) -> bool | None:
        """Флаг приватности крепости (`+креп`/`-креп`); `None` — профиля нет."""
        document = await self.profiles.find_one(
            {'tg_id': int(tg_id), 'season_id': int(season_id)},
            {'fortress_visible': 1})
        if not document:
            return None
        return bool(document.get('fortress_visible', True))

    async def set_fortress_visible(self, tg_id: int, season_id: int, visible: bool,
                                   *, now: float) -> bool:
        """Атомарно переключить видимость крепости в существующем профиле.

        `True` — документ обновлён, `False` — профиля сезона ещё нет.
        """
        result = await self.profiles.update_one(
            {'tg_id': int(tg_id), 'season_id': int(season_id)},
            {'$set': {'fortress_visible': bool(visible), 'updated_at': float(now)},
             '$inc': {'revision': 1}})
        return bool(result.matched_count)

    # ------------------------------------------------------------------
    # Участие в чате (§5)
    # ------------------------------------------------------------------

    async def latest_participant_chat(self, tg_id: int, season_id: int) -> int | None:
        """ID последней беседы сезона, где игрок бросал или получал снежки.

        Mini App не выбирает беседу вручную: локальный топ показывается для
        последней беседы игрока (решение владельца 2026-12-16).
        """
        document = await self.participants.find_one(
            {'tg_id': int(tg_id), 'season_id': int(season_id)},
            {'chat_id': 1}, sort=[('last_interaction_at', -1)])
        if not document:
            return None
        chat_id = document.get('chat_id')
        if isinstance(chat_id, bool) or not isinstance(chat_id, int) or chat_id == 0:
            return None
        return int(chat_id)

    async def touch_participant(self, tg_id: int, chat_id: int, season_id: int,
                                now: float) -> None:
        """Отметить участие игрока в беседе (upsert, `last_interaction_at` — не назад)."""
        await self.participants.update_one(
            {'tg_id': int(tg_id), 'chat_id': int(chat_id),
             'season_id': int(season_id)},
            {'$setOnInsert': {'tg_id': int(tg_id), 'chat_id': int(chat_id),
                              'season_id': int(season_id)},
             '$max': {'last_interaction_at': float(now)}},
            upsert=True)

    async def list_participants(self, chat_id: int, season_id: int,
                                limit: int | None = None) -> list[dict[str, Any]]:
        """Участники беседы сезона, свежие — первыми."""
        cursor = self.participants.find(
            {'chat_id': int(chat_id), 'season_id': int(season_id)}
        ).sort('last_interaction_at', -1)
        if limit is not None:
            cursor = cursor.limit(int(limit))
        return await cursor.to_list(None)

    async def participant_ids(self, chat_id: int, season_id: int) -> list[int]:
        participants = await self.list_participants(chat_id, season_id)
        return [int(record['tg_id']) for record in participants]

    async def chat_top(self, chat_id: int, season_id: int,
                       limit: int = 10) -> list[Profile]:
        """Локальный топ беседы: только участники, бросавшие/получавшие снежки (§5)."""
        ids = await self.participant_ids(chat_id, season_id)
        if not ids:
            return []
        profiles = await self.get_profiles(ids, season_id)
        profiles.sort(key=lambda profile: (-int(profile.seasonal_xp), int(profile.tg_id)))
        return profiles[:max(0, int(limit))]

    # ------------------------------------------------------------------
    # Журнал (§11)
    # ------------------------------------------------------------------

    async def add_journal_event(self, event: dict[str, Any]) -> Any:
        """Записать событие журнала. Возвращает `inserted_id`."""
        result = await self.journal.insert_one(dict(event))
        return result.inserted_id

    async def add_journal_events(self, events: Sequence[dict[str, Any]]) -> int:
        """Записать несколько событий журнала (массовый бросок). Возвращает число."""
        items = [dict(event) for event in events]
        if not items:
            return 0
        result = await self.journal.insert_many(items)
        return len(result.inserted_ids)

    async def list_journal(self, season_id: int, *,
                           chat_id: Any = _UNSET,
                           caster_tg_id: int | None = None,
                           target_tg_id: int | None = None,
                           limit: int = 50) -> list[dict[str, Any]]:
        """События журнала сезона (свежие первыми), с фильтрами."""
        query: dict[str, Any] = {'season_id': int(season_id)}
        if chat_id is not _UNSET:
            query['chat_id'] = None if chat_id is None else int(chat_id)
        if caster_tg_id is not None:
            query['caster_tg_id'] = int(caster_tg_id)
        if target_tg_id is not None:
            query['target_tg_id'] = int(target_tg_id)
        cursor = self.journal.find(query).sort('created_at', -1).limit(int(limit))
        return await cursor.to_list(None)

    # ------------------------------------------------------------------
    # Идемпотентность (§10)
    # ------------------------------------------------------------------

    async def claim_command(self, command_key: str, *, now: float,
                            caster_tg_id: int | None = None,
                            target_tg_id: int | None = None) -> bool:
        """Занять ключ команды. `False` — ключ уже был (повтор/дубль доставки)."""
        document = {
            'command_key': str(command_key),
            'caster_tg_id': None if caster_tg_id is None else int(caster_tg_id),
            'target_tg_id': None if target_tg_id is None else int(target_tg_id),
            'created_at': float(now),
            'expires_at': _utc_from_ts(float(now) + COMMAND_KEY_TTL_SECONDS),
            'response': None,
            'done': False,
        }
        try:
            await self.command_keys.insert_one(document)
        except DuplicateKeyError:
            return False
        return True

    async def get_command(self, command_key: str) -> dict[str, Any] | None:
        return await self.command_keys.find_one({'command_key': str(command_key)})

    async def complete_command(self, command_key: str, response: Any = None) -> None:
        """Сохранить кэшированный ответ для повтора ключа."""
        await self.command_keys.update_one(
            {'command_key': str(command_key)},
            {'$set': {'response': response, 'done': True}})

    async def release_command(self, command_key: str) -> None:
        """Освободить ключ, если команда не состоялась (профиль не изменён)."""
        await self.command_keys.delete_one({'command_key': str(command_key)})

    # ------------------------------------------------------------------
    # Сезонная смена (§3)
    # ------------------------------------------------------------------

    async def purge_seasons_before(self, season_id: int) -> dict[str, int]:
        """Удалить игровое состояние сезонов старше `season_id` (архива нет, §3).

        Удаляются профили старых сезонов, записи участия и журнал старых сезонов.
        Ключи идемпотентности не трогаем — они живут по TTL 24 ч (§10).
        Идемпотентно: повторный вызов с тем же `season_id` ничего не удалит.
        """
        await self._preserve_languages_before_purge(season_id)
        query = {'season_id': {'$lt': int(season_id)}}
        profiles = await self.profiles.delete_many(query)
        participants = await self.participants.delete_many(query)
        journal = await self.journal.delete_many(query)
        await self.hint_seen.delete_many(query)
        return {
            'profiles': int(profiles.deleted_count),
            'participants': int(participants.deleted_count),
            'journal': int(journal.deleted_count),
        }


def journal_event(*, season_id: int, caster_tg_id: int, target_tg_id: int,
                  kind: str, created_at: float, salvo_size: int = 1,
                  outcomes: Sequence[str] = (), strongest_outcome: str = 'miss',
                  effect: str | None = None, energy_granted: int = 0,
                  energy_reason: str | None = None,
                  chat_id: int | None = None) -> dict[str, Any]:
    """Собрать документ события `snowball_journal` по схеме протокола §11."""
    return {
        'season_id': int(season_id),
        'chat_id': None if chat_id is None else int(chat_id),
        'caster_tg_id': int(caster_tg_id),
        'target_tg_id': int(target_tg_id),
        'kind': str(kind),
        'salvo_size': int(salvo_size),
        'outcomes': [str(outcome) for outcome in outcomes],
        'strongest_outcome': str(strongest_outcome),
        'effect': effect,
        'energy_granted': int(energy_granted),
        'energy_reason': energy_reason,
        'created_at': float(created_at),
    }
