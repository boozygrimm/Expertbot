"""Фразы разнообразят отчёт, но не меняют правила и параметры игры."""
from unittest.mock import patch

from handlers.snowball import _freeze_lines, _render_item_lines
from snowball.effect_messages import _EFFECT_LINES, effect_phrase
from snowball.messages import PHRASES
from snowball.models import Config, DEFAULT_EFFECTS, POLYGON_EFFECTS, Effect


def test_every_registered_effect_has_diverse_lines_in_both_languages():
    effect_ids = {effect.id for effect in DEFAULT_EFFECTS}
    effect_ids.update(effect.id for _, effect in POLYGON_EFFECTS)
    assert set(_EFFECT_LINES) == effect_ids
    for variants in _EFFECT_LINES.values():
        assert len(variants) == 2
        for language_lines in variants:
            assert len(set(language_lines)) >= 2
            assert all(line.strip() for line in language_lines)
    assert len(set(PHRASES['ru']['freeze'])) >= 50
    assert len(set(PHRASES['en']['freeze'])) >= 25
    for lang in ('ru', 'en'):
        for text in PHRASES[lang]['freeze']:
            assert 'ИМЯ' in text.format(target='ИМЯ')


def test_effect_and_freeze_durations_preserved_for_direct_and_redirected_hits():
    config = Config(effect_duration_seconds=91)
    for lang, duration, effect_duration in [('ru', '30 с', '1 мин 31 с'),
                                             ('en', '30 sec', '1 min 31 sec')]:
        for prefix in ('', 'dodge_', 'counter_'):
            item = {prefix + 'effect_id': 'sneeze', prefix + 'freeze_seconds': 30}
            with patch('snowball.effect_messages.random.choice', side_effect=lambda xs: xs[0]):
                lines = _freeze_lines(item, prefix=prefix, name='Игрок', lang=lang, config=config)
            # Лёд и эффект теперь одной строкой, реплика — следом.
            assert duration in lines[1]
            assert effect_duration in lines[1]
            assert lines[2] == _EFFECT_LINES['sneeze'][0 if lang == 'ru' else 1][0]


def test_unknown_or_absent_effect_has_no_misleading_comment():
    config = Config(effects=(Effect('custom', 1, 'Свой эффект', 'Custom effect'),))
    assert effect_phrase('ru', 'custom') is None
    lines = _freeze_lines({'effect_id': 'custom', 'freeze_seconds': 30},
                          prefix='', name='Игрок', lang='ru', config=config)
    assert len(lines) == 2
    assert 'Свой эффект' in lines[-1]
    lines = _freeze_lines({'freeze_seconds': 30}, prefix='', name='Игрок', lang='ru', config=config)
    assert len(lines) == 2


def test_weak_hit_does_not_add_effect_comment():
    item = {'target_tg_id': 2, 'outcome': 'freeze', 'applied': False, 'effect_id': 'sneeze'}
    lines = _render_item_lines(item, lang='ru', names={}, caster_id=1, config=Config())
    assert not any(line in lines for line in _EFFECT_LINES['sneeze'][0])
    assert not any('✨' in line for line in lines)


def test_effect_comment_follows_actual_recipient_in_throw_paths():
    names = {1: {'display_name': 'Отправитель'}, 2: {'display_name': 'Цель'},
             3: {'display_name': 'Друг'}}
    cases = (
        ({'outcome': 'freeze', 'target_tg_id': 2, 'effect_id': 'hiccups',
          'freeze_seconds': 30}, 'Цель'),
        ({'outcome': 'dodge', 'target_tg_id': 2, 'dodge_target_tg_id': 3,
          'dodge_outcome': 'freeze', 'dodge_effect_id': 'hiccups',
          'dodge_freeze_seconds': 30}, 'Друг'),
        ({'outcome': 'counter', 'target_tg_id': 2, 'counter_outcome': 'freeze',
          'counter_effect_id': 'hiccups', 'counter_freeze_seconds': 30}, 'Отправитель'),
    )
    for item, recipient in cases:
        with patch('snowball.effect_messages.random.choice', side_effect=lambda xs: xs[0]):
            lines = _render_item_lines(item, lang='ru', names=names, caster_id=1, config=Config())
        assert any(recipient in line for line in lines)
        assert any('🧊 Заморозка: 30 с' in line for line in lines)
        assert any('✨ Икота — 6 ч 0 мин' in line for line in lines)
        assert _EFFECT_LINES['hiccups'][0][0] in lines


# ---- Комбо «тройная упаковка» -----------------------------------------------
# Комбо-реплику ищем по перечислению названий эффектов, а не по префиксу
# эмодзи: случайная freeze-фраза тоже может начинаться с 🎁 («Для … прибыл
# сюрприз…»), и проверка по префиксу падала в ~3,4% рендеров (CI на мёржде
# PR #532, 2026-12-21). Перечисление «Чихает, Дрожь» встречается только в
# шаблонах combo.

def _combo_lines(lines):
    return [line for line in lines if 'Чихает, Дрожь' in line]


def test_combo_stack_appends_quip_with_effect_titles():
    item = {'target_tg_id': 2, 'outcome': 'freeze', 'applied': True,
            'effect_id': 'sneeze', 'freeze_seconds': 30,
            'combo_effect_ids': ['sneeze', 'shiver', 'frost']}
    lines = _render_item_lines(item, lang='ru', names={}, caster_id=1,
                               config=Config())
    combo = _combo_lines(lines)
    assert len(combo) == 1, lines
    assert combo[0].startswith(('🧱', '🎁', '📦'))
    assert 'Чихает, Дрожь, Изморозь' in combo[0]
    quip_index = lines.index(combo[0])
    ice_index = next(index for index, line in enumerate(lines)
                     if line.startswith('🧊'))
    assert quip_index > ice_index  # после блока заморозки/эффекта
    # Без комбо реплики нет — свежесть чата сохраняется.
    item.pop('combo_effect_ids')
    plain = _render_item_lines(item, lang='ru', names={}, caster_id=1,
                               config=Config())
    assert _combo_lines(plain) == []


def test_combo_quip_ignores_partial_stacks():
    item = {'target_tg_id': 2, 'outcome': 'freeze', 'applied': True,
            'effect_id': 'sneeze', 'freeze_seconds': 30,
            'combo_effect_ids': ['sneeze', 'shiver']}
    lines = _render_item_lines(item, lang='ru', names={}, caster_id=1,
                               config=Config())
    assert _combo_lines(lines) == []
