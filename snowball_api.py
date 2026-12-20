"""HTTP API «Снежков» — тонкий слой над `SnowballService` (Этап C).

Маршруты отдельного пространства `/api/snowball/*`, монтируются на тот же
aiohttp-сервер, что и RAID (`app_setup.start_healthcheck_server`). Модуль не
содержит игровых правил: любой изменяющий запрос превращается в вызов одного
метода `SnowballService` — того же сервиса, который будет вызывать
Telegram-обработчик (план, Этап C: «Если команда из бота и Mini App меняет
одну запись, обе должны вызывать один серверный доменный сервис»).

Срез Этапа C (решение владельца 2026-12-15) — API «крепости» для Mini App:
состояние, ручная лепка, свой сезонный журнал, локальный топ беседы.
Бросков из Mini App нет: броски — только из Telegram (Этап D), через тот же
серверный сервис.

Безопасность (план, Этап C):

- личность — только из `Telegram.WebApp.initData`, проверенного существующим
  способом (`raid_api.verify_telegram_init_data` — HMAC-SHA256 с токеном бота);
  клиентские `tg_id`, имена и результаты броска не принимаются на веру;
- состояние и журнал отдаются только про себя; чужой журнал крепости через API
  не отдаётся; локальный топ беседы — обезличенная сводка (имя, опыт, ранг);
- изменяющие действия Mini App идемпотентны по ключу
  `app:{tg_id}:{action}:{target}:{season_id}:{request_id}` (решение владельца
  2026-12-15): `request_id` — одноразовый идентификатор нажатия, повтор того
  же нажатия возвращает кэшированный ответ;
- rate limits (`SlidingWindowLimiter`), ограничение размера JSON-тела
  (`_read_json_body`), CORS только для известных origin;
- ответы об ошибках — короткий код + HTTP-статус, без утечки деталей.
"""
from __future__ import annotations

import logging
import re
from typing import Any

from aiohttp import web

from raid_api import (
    SlidingWindowLimiter,
    _read_json_body,
    create_raid_cors_middleware,
    extract_init_data_from_request,
    verify_telegram_init_data,
)
from snowball import core
from snowball.languages import available_ui_languages
from snowball.models import (
    CooldownActive,
    InsufficientStock,
    InvalidCommand,
    NoTargetsAvailable,
    NotEnoughEnergy,
    SeasonClosed,
    SnowballError,
)
from snowball.service import RaceExhausted, SnowballService, app_key
from snowball.settings import snowball_enabled
from snowball.store import SnowballStore

logger = logging.getLogger(__name__)

#: Префикс маршрутов игры (отдельно от `/api/raid/*`).
SNOWBALL_API_PREFIX = '/api/snowball'

#: Лимиты размера JSON-тела: команды небольшие.
MAX_COMMAND_BODY_BYTES = 4 * 1024

#: `request_id` нажатия Mini App: UUID/короткий токен без пробелов.
REQUEST_ID_RE = re.compile(r'^[A-Za-z0-9_-]{8,64}$')

#: Коды ошибок ядра/сервиса → HTTP-статус.
_ERROR_STATUS: dict[str, int] = {
    'bad_request': 400,
    'request_id_required': 400,
    'bad_request_id': 400,
    'bad_limit': 400,
    'bad_language': 400,
    'self_throw': 400,
    'bad_salvo': 400,
    'bad_mass_count': 400,
    'unknown_target': 400,
    'bad_count': 400,
    'bad_branch': 400,
    'command_pending': 409,
    'manual_craft_active': 409,
    'warehouse_full': 409,
    'branch_complete': 409,
    'build_in_progress': 409,
    'not_enough_energy': 409,
    'frozen': 409,
    'cooldown': 409,
    'no_stock': 409,
    'no_targets': 409,
    'season_closed': 423,
    'race_exhausted': 503,
}

#: Ошибки сервиса → код ответа (проверяются до общих `InvalidCommand`).
_ERROR_CODES: tuple[tuple[type[SnowballError], str], ...] = (
    (InsufficientStock, 'no_stock'),
    (NotEnoughEnergy, 'not_enough_energy'),
    (CooldownActive, 'cooldown'),
    (NoTargetsAvailable, 'no_targets'),
    (SeasonClosed, 'season_closed'),
    (RaceExhausted, 'race_exhausted'),
)


def _error_payload(code: str, message: str | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {'ok': False, 'error': code}
    if message:
        payload['message'] = message
    return payload


def _service_error_response(exc: SnowballError) -> web.Response:
    """Перевести исключение сервиса в короткий JSON-ответ."""
    code = 'bad_request'
    message = str(exc) or None
    for err_type, err_code in _ERROR_CODES:
        if isinstance(exc, err_type):
            code = err_code
            break
    else:
        if isinstance(exc, InvalidCommand):
            code = exc.code or 'bad_request'
            message = str(exc) or None
    status = _ERROR_STATUS.get(code, 400)
    payload = _error_payload(code, message)
    if isinstance(exc, NotEnoughEnergy):
        # Mini App показывает «нужно 5 ⚡, есть 1 ⚡» без разбора текста.
        payload['price'] = int(exc.price)
        payload['energy'] = int(exc.energy)
    return web.json_response(payload, status=status)


def _parse_int(value: Any) -> int | None:
    """Строгий int без bool и дробных строк — для id и счётчиков."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        sign = text[0] in '+-'
        digits = text[1:] if sign else text
        if digits.isdigit():
            return int(text)
    return None


def _parse_chat_id(value: Any) -> int | None:
    """ID беседы Telegram: отрицательный или положительный int, не ноль."""
    parsed = _parse_int(value)
    if parsed is None or parsed == 0 or abs(parsed) > 9_999_999_999_999:
        return None
    return parsed


def _parse_language(value: Any) -> str:
    code = value.strip().lower() if isinstance(value, str) else ''
    return code if code in available_ui_languages() else 'ru'


def register_snowball_routes(
    app: web.Application,
    db_inst: Any,
    *,
    bot_token: str | None = None,
    cors_origins: set[str] | None = None,
    service: SnowballService | None = None,
) -> None:
    """Подключить CORS и маршруты `/api/snowball/*` к aiohttp-приложению.

    `service` можно передать готовым (тесты); иначе он строится над переданной
    базой, если модуль включён (`SNOWBALL_ENABLED=1`, см. `snowball.settings`).
    Выключенный модуль отвечает 503 на `/api/snowball/*` — маршруты существуют,
    но ничего не читают и не пишут.
    """
    app.middlewares.append(
        create_raid_cors_middleware(cors_origins, prefix=SNOWBALL_API_PREFIX + '/'))
    limiter = SlidingWindowLimiter()

    if service is None and db_inst is not None and snowball_enabled():
        service = SnowballService(SnowballStore(db_inst))

    async def _auth_user(request: web.Request) -> dict[str, Any] | None:
        """Пользователь только из подписанного Telegram initData."""
        raw_tma = extract_init_data_from_request(request)
        if not raw_tma:
            return None
        return verify_telegram_init_data(raw_tma, bot_token=bot_token)

    def _limited(key: str, *, limit: int, window: float = 60.0) -> bool:
        try:
            return limiter.allow(key, limit=limit, window_seconds=window)
        except Exception:  # noqa: BLE001 - лимитер не должен ронять запрос
            return True

    async def handle_health(_request: web.Request) -> web.Response:
        return web.json_response({
            'ok': True,
            'service': 'snowball',
            'enabled': service is not None,
            'db': db_inst is not None,
        })

    async def handle_state(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        if user is None:
            return web.json_response(_error_payload('unauthorized'), status=401)
        if service is None:
            return web.json_response(_error_payload('module_disabled'), status=503)
        if not _limited(f'snowball:state:{user["tg_id"]}', limit=120):
            return web.json_response(_error_payload('rate_limited'), status=429)
        payload: dict[str, Any] = {}
        if request.method == 'POST':
            payload, err_resp = await _read_json_body(
                request, max_bytes=MAX_COMMAND_BODY_BYTES)
            if err_resp is not None:
                return err_resp
            raw_language = payload.get('language')
        else:
            raw_language = request.query.get('language')
        try:
            state = await service.get_state(
                user['tg_id'], language=_parse_language(raw_language),
                username=user.get('username') or None,
                display_name=user.get('display_name') or None)
        except SnowballError as exc:
            return _service_error_response(exc)
        return web.json_response(state)

    async def handle_craft_start(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        if user is None:
            return web.json_response(_error_payload('unauthorized'), status=401)
        if service is None:
            return web.json_response(_error_payload('module_disabled'), status=503)
        if not _limited(f'snowball:craft:{user["tg_id"]}', limit=10):
            return web.json_response(_error_payload('rate_limited'), status=429)
        payload, err_resp = await _read_json_body(
            request, max_bytes=MAX_COMMAND_BODY_BYTES)
        if err_resp is not None:
            return err_resp
        request_id = payload.get('request_id')
        if request_id is None or request_id == '':
            return web.json_response(
                _error_payload('request_id_required',
                               'нужен одноразовый request_id нажатия'), status=400)
        if not isinstance(request_id, str) or not REQUEST_ID_RE.match(request_id):
            return web.json_response(_error_payload('bad_request_id'), status=400)
        season_id = core.season_id_for(service.now())
        command_key = (app_key(user['tg_id'], 'craft', None, season_id, request_id)
                       if season_id is not None else None)
        try:
            state = await service.start_manual_craft(
                user['tg_id'], language=_parse_language(payload.get('language')),
                command_key=command_key)
        except SnowballError as exc:
            return _service_error_response(exc)
        return web.json_response(state)

    async def handle_craft_collect(request: web.Request) -> web.Response:
        user = await _auth_user(request)
        if user is None:
            return web.json_response(_error_payload('unauthorized'), status=401)
        if service is None:
            return web.json_response(_error_payload('module_disabled'), status=503)
        if not _limited(f'snowball:craftcollect:{user["tg_id"]}', limit=60):
            return web.json_response(_error_payload('rate_limited'), status=429)
        payload, err_resp = await _read_json_body(
            request, max_bytes=MAX_COMMAND_BODY_BYTES)
        if err_resp is not None:
            return err_resp
        try:
            state = await service.collect_manual_craft(
                user['tg_id'], language=_parse_language(payload.get('language')))
        except SnowballError as exc:
            return _service_error_response(exc)
        return web.json_response(state)

    async def handle_journal(request: web.Request) -> web.Response:
        """Свой сезонный журнал. Чужой журнал и журнал беседы через API не отдаются."""
        user = await _auth_user(request)
        if user is None:
            return web.json_response(_error_payload('unauthorized'), status=401)
        if service is None:
            return web.json_response(_error_payload('module_disabled'), status=503)
        if not _limited(f'snowball:journal:{user["tg_id"]}', limit=60):
            return web.json_response(_error_payload('rate_limited'), status=429)
        raw_limit = request.query.get('limit', '50')
        limit = _parse_int(raw_limit)
        if limit is None or limit < 1 or limit > 100:
            return web.json_response(_error_payload('bad_limit'), status=400)
        try:
            events = await service.get_journal(user['tg_id'], limit=limit)
        except SnowballError as exc:
            return _service_error_response(exc)
        # Подписи участников для своего журнала: только имена профилей сезона
        # (то, что и так видно в чатах), без чужих журналов и чужих крепостей.
        ids: set[int] = {int(user['tg_id'])}
        for event in events:
            for key in ('caster_tg_id', 'target_tg_id'):
                value = event.get(key)
                if isinstance(value, int) and not isinstance(value, bool):
                    ids.add(value)
        try:
            names = await service.profile_names(sorted(ids))
        except Exception:  # noqa: BLE001 - подписи не должны ломать журнал
            names = {}
        return web.json_response({
            'ok': True, 'events': events,
            'names': {str(tg_id): entry for tg_id, entry in names.items()},
        })

    async def handle_achievements(request: web.Request) -> web.Response:
        """Свои достижения сезона: реестр с прогрессом и моментами выдачи."""
        user = await _auth_user(request)
        if user is None:
            return web.json_response(_error_payload('unauthorized'), status=401)
        if service is None:
            return web.json_response(_error_payload('module_disabled'), status=503)
        if not _limited(f'snowball:achievements:{user["tg_id"]}', limit=60):
            return web.json_response(_error_payload('rate_limited'), status=429)
        try:
            payload = await service.achievements_view(
                user['tg_id'],
                language=_parse_language(request.query.get('language')))
        except SnowballError as exc:
            return _service_error_response(exc)
        return web.json_response(payload)

    async def handle_top(request: web.Request) -> web.Response:
        """Локальный топ беседы: имя, опыт, ранг участников-игроков этой беседы."""
        user = await _auth_user(request)
        if user is None:
            return web.json_response(_error_payload('unauthorized'), status=401)
        if service is None:
            return web.json_response(_error_payload('module_disabled'), status=503)
        if not _limited(f'snowball:top:{user["tg_id"]}', limit=60):
            return web.json_response(_error_payload('rate_limited'), status=429)
        chat_id = _parse_chat_id(request.query.get('chat_id'))
        if chat_id is None:
            return web.json_response(
                _error_payload('bad_request', 'chat_id'), status=400)
        raw_limit = request.query.get('limit', '10')
        limit = _parse_int(raw_limit)
        if limit is None or limit < 1 or limit > 50:
            return web.json_response(_error_payload('bad_limit'), status=400)
        try:
            entries = await service.chat_top(chat_id, limit=limit)
        except SnowballError as exc:
            return _service_error_response(exc)
        return web.json_response({'ok': True, 'entries': entries})

    async def handle_top_latest(request: web.Request) -> web.Response:
        """Топ последней беседы игрока (Mini App не выбирает чат вручную)."""
        user = await _auth_user(request)
        if user is None:
            return web.json_response(_error_payload('unauthorized'), status=401)
        if service is None:
            return web.json_response(_error_payload('module_disabled'), status=503)
        if not _limited(f'snowball:top:{user["tg_id"]}', limit=60):
            return web.json_response(_error_payload('rate_limited'), status=429)
        raw_limit = request.query.get('limit', '10')
        limit = _parse_int(raw_limit)
        if limit is None or limit < 1 or limit > 50:
            return web.json_response(_error_payload('bad_limit'), status=400)
        try:
            latest = await service.latest_chat_top(user['tg_id'], limit=limit)
        except SnowballError as exc:
            return _service_error_response(exc)
        return web.json_response({'ok': True, **latest})

    async def handle_language(request: web.Request) -> web.Response:
        """Сохранить язык Mini App в профиле игрока (RU/EN, в preview — uk/fa/it/es)."""
        user = await _auth_user(request)
        if user is None:
            return web.json_response(_error_payload('unauthorized'), status=401)
        if service is None:
            return web.json_response(_error_payload('module_disabled'), status=503)
        if not _limited(f'snowball:language:{user["tg_id"]}', limit=30):
            return web.json_response(_error_payload('rate_limited'), status=429)
        payload, err_resp = await _read_json_body(
            request, max_bytes=MAX_COMMAND_BODY_BYTES)
        if err_resp is not None:
            return err_resp
        language = payload.get('language')
        if not isinstance(language, str) or language.strip().lower() not in available_ui_languages():
            return web.json_response(_error_payload('bad_language'), status=400)
        try:
            state = await service.set_language(
                user['tg_id'], _parse_language(language),
                username=user.get('username') or None,
                display_name=user.get('display_name') or None)
        except SnowballError as exc:
            return _service_error_response(exc)
        return web.json_response(state)

    async def handle_fortress_visibility(request: web.Request) -> web.Response:
        """Переключатель `+креп`/`-креп` из Mini App (один MVP-флаг)."""
        user = await _auth_user(request)
        if user is None:
            return web.json_response(_error_payload('unauthorized'), status=401)
        if service is None:
            return web.json_response(_error_payload('module_disabled'), status=503)
        if not _limited(f'snowball:fortress:{user["tg_id"]}', limit=30):
            return web.json_response(_error_payload('rate_limited'), status=429)
        payload, err_resp = await _read_json_body(
            request, max_bytes=MAX_COMMAND_BODY_BYTES)
        if err_resp is not None:
            return err_resp
        visible = payload.get('visible')
        if not isinstance(visible, bool):
            return web.json_response(_error_payload('bad_request', 'visible'), status=400)
        request_id = payload.get('request_id')
        command_key = None
        if request_id is not None:
            if not isinstance(request_id, str) or not REQUEST_ID_RE.match(request_id):
                return web.json_response(_error_payload('bad_request_id'), status=400)
            season_id = core.season_id_for(service.now())
            command_key = (app_key(user['tg_id'], 'fortress', None, season_id, request_id)
                           if season_id is not None else None)
        try:
            state = await service.set_fortress_visibility(
                user['tg_id'], visible, language=_parse_language(payload.get('language')),
                command_key=command_key,
                username=user.get('username') or None,
                display_name=user.get('display_name') or None)
        except SnowballError as exc:
            return _service_error_response(exc)
        return web.json_response(state)

    async def handle_upgrade(request: web.Request) -> web.Response:
        """Купить подуровень постройки за Энергию (кнопка в карточке Mini App).

        Идемпотентно по `request_id` нажатия (`app:{tg}:upgrade:{branch}:{season}:{request_id}`).
        Ответ — свежее состояние крепости со всеми карточками построек.
        """
        user = await _auth_user(request)
        if user is None:
            return web.json_response(_error_payload('unauthorized'), status=401)
        if service is None:
            return web.json_response(_error_payload('module_disabled'), status=503)
        if not _limited(f'snowball:upgrade:{user["tg_id"]}', limit=30):
            return web.json_response(_error_payload('rate_limited'), status=429)
        payload, err_resp = await _read_json_body(
            request, max_bytes=MAX_COMMAND_BODY_BYTES)
        if err_resp is not None:
            return err_resp
        branch = payload.get('branch')
        if not isinstance(branch, str) or not branch.strip():
            return web.json_response(_error_payload('bad_branch'), status=400)
        request_id = payload.get('request_id')
        if request_id is None or request_id == '':
            return web.json_response(
                _error_payload('request_id_required',
                               'нужен одноразовый request_id нажатия'), status=400)
        if not isinstance(request_id, str) or not REQUEST_ID_RE.match(request_id):
            return web.json_response(_error_payload('bad_request_id'), status=400)
        season_id = core.season_id_for(service.now())
        command_key = (app_key(user['tg_id'], f'upgrade:{branch.strip()}', None,
                               season_id, request_id)
                       if season_id is not None else None)
        try:
            state = await service.buy_upgrade(
                user['tg_id'], branch.strip(),
                language=_parse_language(payload.get('language')),
                command_key=command_key,
                username=user.get('username') or None,
                display_name=user.get('display_name') or None)
        except SnowballError as exc:
            return _service_error_response(exc)
        return web.json_response(state)

    app.router.add_get(f'{SNOWBALL_API_PREFIX}/health', handle_health)
    app.router.add_get(f'{SNOWBALL_API_PREFIX}/state', handle_state)
    app.router.add_post(f'{SNOWBALL_API_PREFIX}/state', handle_state)
    app.router.add_post(f'{SNOWBALL_API_PREFIX}/craft/start', handle_craft_start)
    app.router.add_post(f'{SNOWBALL_API_PREFIX}/craft/collect', handle_craft_collect)
    app.router.add_get(f'{SNOWBALL_API_PREFIX}/journal', handle_journal)
    app.router.add_get(f'{SNOWBALL_API_PREFIX}/achievements', handle_achievements)
    app.router.add_get(f'{SNOWBALL_API_PREFIX}/top', handle_top)
    app.router.add_get(f'{SNOWBALL_API_PREFIX}/top/latest', handle_top_latest)
    app.router.add_post(f'{SNOWBALL_API_PREFIX}/language', handle_language)
    app.router.add_post(f'{SNOWBALL_API_PREFIX}/fortress', handle_fortress_visibility)
    app.router.add_post(f'{SNOWBALL_API_PREFIX}/upgrade', handle_upgrade)
