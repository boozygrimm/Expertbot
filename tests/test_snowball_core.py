"""«Снежки» — юнит-тесты чистого игрового ядра (Этап B).

Импортируют только `snowball` (без aiogram, motor, Telegram и Mongo).
Время и случайность инъектируются явно; правила — docs/SNOWBALL_GAME_PROTOCOL.md.
"""
from __future__ import annotations

import random
import unittest
from datetime import datetime, timezone

import snowball
from snowball import core, models


def ts(year: int, month: int, day: int = 1, hour: int = 0, minute: int = 0,
       second: int = 0) -> float:
    return datetime(year, month, day, hour, minute, second, tzinfo=timezone.utc).timestamp()


#: Середина сезона 2025: 1 октября 2025 — 1 мая 2026.
NOW = ts(2025, 12, 1, 12, 0, 0)


class SeqRandom:
    """Детерминированный RNG: `random()` берёт значения из очереди, `choice()` —
    первый элемент (или из очереди `choices`), `sample()` — первые k."""

    def __init__(self, values=(), choices=None, samples=None):
        self.values = list(values)
        self.choices = list(choices) if choices is not None else []
        self.samples = list(samples) if samples is not None else []
        self.calls = 0

    def random(self) -> float:
        self.calls += 1
        if not self.values:
            raise AssertionError('SeqRandom: values exhausted')
        return self.values.pop(0)

    def choice(self, seq):
        self.calls += 1
        if self.choices:
            return self.choices.pop(0)
        return seq[0]

    def sample(self, seq, k):
        self.calls += 1
        if self.samples:
            return self.samples.pop(0)
        return list(seq)[:k]


def make_pair(now: float = NOW, config: models.Config = models.DEFAULT_CONFIG):
    return core.create_profile(1, now, config), core.create_profile(2, now, config)


def outcome_roll(outcome: models.Outcome) -> float:
    """Значение random() в [0,1), дающее нужный исход (веса 65/25/5/5)."""
    edges = {'freeze': 0.1, 'miss': 0.7, 'dodge': 0.92, 'counter': 0.99}
    return edges[outcome.value]


class SeasonTests(unittest.TestCase):
    def test_season_window_bounds(self):
        self.assertEqual(core.season_id_for(ts(2025, 10, 1)), 2025)   # открытие 00:00 UTC
        self.assertEqual(core.season_id_for(ts(2026, 4, 30, 23, 59, 59)), 2025)
        # 1 мая 00:00 UTC — межсезонье (окно полуоткрытое).
        self.assertIsNone(core.season_id_for(ts(2026, 5, 1)))
        self.assertIsNone(core.season_id_for(ts(2026, 9, 30, 23, 59, 59)))
        self.assertEqual(core.season_id_for(ts(2026, 10, 1)), 2026)
        self.assertEqual(core.season_id_for(ts(2026, 1, 15)), 2025)

    def test_season_bounds(self):
        start, end = core.season_bounds(2026)
        self.assertEqual(start, ts(2026, 10, 1))
        self.assertEqual(end, ts(2027, 5, 1))
        self.assertEqual(end, core.season_bounds(2026)[1])

    def test_is_season_active_and_closed_error(self):
        self.assertTrue(core.is_season_active(NOW))
        self.assertFalse(core.is_season_active(ts(2026, 6, 1)))
        self.assertEqual(core.current_season(NOW), 2025)
        with self.assertRaises(models.SeasonClosed):
            core.create_profile(1, ts(2026, 6, 1))

    def test_create_profile_defaults(self):
        profile = core.create_profile(42, NOW, language='en', username='u', display_name='U')
        self.assertEqual(profile.tg_id, 42)
        self.assertEqual(profile.season_id, 2025)
        self.assertEqual(profile.language, 'en')
        self.assertEqual(profile.stock, 3)
        self.assertEqual(profile.capacity, 5)
        self.assertAlmostEqual(profile.production_rate, 1.0 / 3600.0)
        self.assertEqual((profile.seasonal_xp, profile.energy), (0, 0))
        self.assertEqual(profile.upgrades, {})
        self.assertEqual(profile.seen_effects, [])
        self.assertIsNone(profile.frozen_until)
        self.assertIsNone(profile.effect)
        self.assertEqual(profile.rank, models.PLAYER_RANK)
        self.assertEqual(profile.last_production_at, NOW)

    def test_unknown_language_falls_back_to_ru(self):
        profile = core.create_profile(1, NOW, language='xx')
        self.assertEqual(profile.language, 'ru')


class NameCacheTests(unittest.TestCase):
    def test_name_refreshes_only_after_24h(self):
        profile = core.create_profile(1, NOW, username='old', display_name='Old')
        self.assertFalse(core.refresh_name(profile, NOW + 3600, username='new',
                                           display_name='New'))
        self.assertEqual(profile.username, 'old')
        self.assertTrue(core.refresh_name(profile, NOW + 24 * 3600, username='new',
                                          display_name='New'))
        self.assertEqual(profile.username, 'new')
        self.assertEqual(profile.display_name, 'New')

    def test_name_updates_when_cache_empty(self):
        profile = core.create_profile(1, NOW)
        self.assertIsNone(profile.name_updated_at)
        self.assertTrue(core.refresh_name(profile, NOW, username='x', display_name='X'))
        self.assertEqual(profile.name_updated_at, NOW)


class ProductionTests(unittest.TestCase):
    def test_one_snowball_per_hour(self):
        profile = core.create_profile(1, NOW)
        self.assertEqual(core.apply_production(profile, NOW + 3600), 1)
        self.assertEqual(profile.stock, 4)
        self.assertEqual(core.apply_production(profile, NOW + 7200), 1)
        self.assertEqual(profile.stock, 5)

    def test_capacity_cap_and_overflow_lost(self):
        profile = core.create_profile(1, NOW)
        # 10 часов → 10 снежков, но вместимость 5.
        self.assertEqual(core.apply_production(profile, NOW + 10 * 3600), 2)
        self.assertEqual(profile.stock, 5)
        # Избыток не накапливается: через 5 часов после полного склада — всё ещё 5.
        self.assertEqual(core.apply_production(profile, NOW + 15 * 3600), 0)
        self.assertEqual(profile.stock, 5)

    def test_full_warehouse_never_banks_partial_production(self):
        profile = core.create_profile(1, NOW)
        profile.stock = 5
        core.warm_profile(profile, NOW + 1800)
        self.assertEqual(profile.last_production_at, NOW + 1800)
        profile.stock = 4
        self.assertEqual(core.apply_production(profile, NOW + 3600), 0)
        self.assertEqual(core.apply_production(profile, NOW + 5400), 1)

    def test_fractional_hour_is_carried_forward(self):
        profile = core.create_profile(1, NOW)
        # Частые обращения не сбрасывают производство: дробный остаток копится.
        self.assertEqual(core.apply_production(profile, NOW + 3599), 0)
        self.assertEqual(profile.stock, 3)
        self.assertEqual(profile.last_production_at, NOW)
        self.assertEqual(core.apply_production(profile, NOW + 3600), 1)
        self.assertEqual(profile.stock, 4)
        self.assertEqual(profile.last_production_at, NOW + 3600)
        # Через полчаса — ещё ноль, но таймер не сбивается.
        self.assertEqual(core.apply_production(profile, NOW + 5400), 0)
        self.assertEqual(core.apply_production(profile, NOW + 7200), 1)
        self.assertEqual(profile.stock, 5)

    def test_off_season_does_not_produce(self):
        profile = core.create_profile(1, ts(2026, 4, 30, 23, 0, 0))
        stock = profile.stock
        off = ts(2026, 5, 1, 0, 0, 1)
        self.assertEqual(core.apply_production(profile, off), 0)
        self.assertEqual(profile.stock, stock)
        self.assertEqual(profile.last_production_at, off)

    def test_warm_profile_applies_production(self):
        profile = core.create_profile(1, NOW)
        core.warm_profile(profile, NOW + 3600)
        self.assertEqual(profile.stock, 4)
        self.assertEqual(profile.last_production_at, NOW + 3600)


class ManualCraftTests(unittest.TestCase):
    def test_start_and_complete_after_15_minutes(self):
        profile = core.create_profile(1, NOW)
        core.start_manual_craft(profile, NOW)
        self.assertEqual(profile.manual_craft['started_at'], NOW)
        self.assertEqual(profile.manual_craft['duration_ms'], 15 * 60 * 1000)
        self.assertFalse(core.apply_manual_craft(profile, NOW + 14 * 60))
        self.assertEqual(profile.stock, 3)
        self.assertTrue(core.apply_manual_craft(profile, NOW + 15 * 60))
        self.assertEqual(profile.stock, 4)
        self.assertIsNone(profile.manual_craft)

    def test_forbidden_when_stock_full(self):
        profile = core.create_profile(1, NOW)
        profile.stock = 5
        with self.assertRaises(models.InvalidCommand) as ctx:
            core.start_manual_craft(profile, NOW)
        self.assertEqual(ctx.exception.code, 'warehouse_full')

    def test_second_craft_rejected_while_first_active(self):
        profile = core.create_profile(1, NOW)
        core.start_manual_craft(profile, NOW)
        with self.assertRaises(models.InvalidCommand) as ctx:
            core.start_manual_craft(profile, NOW + 60)
        self.assertEqual(ctx.exception.code, 'manual_craft_active')

    def test_stock_cap_on_completion(self):
        profile = core.create_profile(1, NOW)
        profile.stock = 4
        core.start_manual_craft(profile, NOW)
        profile.stock = 5  # склад дозаполнился авто-производством
        core.apply_manual_craft(profile, NOW + 15 * 60)
        self.assertEqual(profile.stock, 5)

    def test_warmth_minus_10s_from_frozen_and_not_below_now(self):
        profile = core.create_profile(1, NOW)
        profile.frozen_until = NOW + 3600
        core.start_manual_craft(profile, NOW)
        core.apply_manual_craft(profile, NOW + 15 * 60)
        self.assertAlmostEqual(profile.frozen_until, NOW + 3600 - 10)

    def test_warmth_clears_freeze_when_expired(self):
        profile = core.create_profile(1, NOW)
        profile.frozen_until = NOW + 300
        core.start_manual_craft(profile, NOW)
        core.apply_manual_craft(profile, NOW + 900)
        self.assertIsNone(profile.frozen_until)

    def test_craft_continues_while_frozen(self):
        profile = core.create_profile(1, NOW)
        profile.frozen_until = NOW + 30
        core.start_manual_craft(profile, NOW)  # из замороженного состояния разрешена
        self.assertTrue(profile.has_manual_craft())
        core.warm_profile(profile, NOW + 15 * 60)
        self.assertEqual(profile.stock, 4)


class EffectExpiryTests(unittest.TestCase):
    def test_effect_expires_after_six_hours(self):
        profile = core.create_profile(1, NOW)
        profile.effect = {'id': 'sneeze', 'since': NOW, 'until': NOW + 6 * 3600}
        self.assertFalse(core.apply_effect_expiry(profile, NOW + 6 * 3600 - 1))
        self.assertIsNotNone(profile.active_effect(NOW + 3600))
        self.assertTrue(core.apply_effect_expiry(profile, NOW + 6 * 3600))
        self.assertIsNone(profile.effect)
        self.assertIsNone(profile.active_effect(NOW + 6 * 3600))

    def test_stack_expiry_removes_only_ended_effects(self):
        profile = core.create_profile(1, NOW)
        profile.effects = [
            {'id': 'sneeze', 'since': NOW, 'until': NOW + 100},
            {'id': 'shiver', 'since': NOW + 1, 'until': NOW + 200},
        ]
        self.assertFalse(core.apply_effect_expiry(profile, NOW + 50))
        self.assertTrue(core.apply_effect_expiry(profile, NOW + 150))
        self.assertEqual([entry['id'] for entry in profile.effects], ['shiver'])
        self.assertEqual(profile.effect['id'], 'shiver')
        self.assertEqual(profile.active_effect(NOW + 150)['id'], 'shiver')


class OutcomeRollTests(unittest.TestCase):
    def test_base_weights_are_65_25_5_5(self):
        weights = models.DEFAULT_CONFIG.outcome_weights
        self.assertEqual(weights[models.Outcome.FREEZE], 65.0)
        self.assertEqual(weights[models.Outcome.MISS], 25.0)
        self.assertEqual(weights[models.Outcome.DODGE], 5.0)
        self.assertEqual(weights[models.Outcome.COUNTER], 5.0)

    def test_thresholds_with_known_rolls(self):
        rng = SeqRandom([0.0, 0.64, 0.65, 0.89, 0.90, 0.94, 0.95, 0.999])
        results = [core.choose_outcome(rng) for _ in range(8)]
        self.assertEqual(results[:2], [models.Outcome.FREEZE, models.Outcome.FREEZE])
        self.assertEqual(results[2:4], [models.Outcome.MISS, models.Outcome.MISS])
        self.assertEqual(results[4:6], [models.Outcome.DODGE, models.Outcome.DODGE])
        self.assertEqual(results[6:8], [models.Outcome.COUNTER, models.Outcome.COUNTER])

    def test_empirical_distribution_matches_weights(self):
        rng = random.Random(20261215)
        counts = {outcome: 0 for outcome in models.Outcome}
        for _ in range(20000):
            counts[core.choose_outcome(rng)] += 1
        self.assertAlmostEqual(counts[models.Outcome.FREEZE] / 20000, 0.65, delta=0.02)
        self.assertAlmostEqual(counts[models.Outcome.MISS] / 20000, 0.25, delta=0.02)
        self.assertAlmostEqual(counts[models.Outcome.DODGE] / 20000, 0.05, delta=0.01)
        self.assertAlmostEqual(counts[models.Outcome.COUNTER] / 20000, 0.05, delta=0.01)

    def test_custom_weights_override(self):
        rng = SeqRandom([0.1])
        weights = {models.Outcome.FREEZE: 0.0, models.Outcome.MISS: 1.0,
                   models.Outcome.DODGE: 0.0, models.Outcome.COUNTER: 0.0}
        self.assertIs(core.choose_outcome(rng, weights=weights), models.Outcome.MISS)


class EffectRegistryTests(unittest.TestCase):
    def test_registry_has_8_to_10_effects_with_distinct_weights(self):
        effects = models.DEFAULT_EFFECTS
        self.assertGreaterEqual(len(effects), 8)
        self.assertLessEqual(len(effects), 10)
        ids = [effect.id for effect in effects]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertGreater(len({effect.weight for effect in effects}), 1)
        self.assertTrue(all(effect.weight > 0 for effect in effects))
        self.assertTrue(all(effect.title_ru and effect.title_en for effect in effects))
        self.assertEqual(len({effect.title_ru for effect in effects}), len(effects))

    def test_roll_effect_respects_weights(self):
        rng = random.Random(7)
        counts = {}
        for _ in range(10000):
            effect_id = core.roll_effect_id(rng)
            counts[effect_id] = counts.get(effect_id, 0) + 1
        # «Чихает» (вес 20) выпадает чаще, чем «Мурашки» (вес 5).
        self.assertGreater(counts['sneeze'], counts['goosebumps'] * 2)
        self.assertEqual(set(counts), set(models.DEFAULT_CONFIG.effect_ids()))

    def test_empty_registry_returns_none(self):
        config = models.Config(effects=())
        self.assertIsNone(core.roll_effect_id(SeqRandom([0.5]), config))

    def test_registry_is_not_hardcoded_in_logic(self):
        custom = (models.Effect('custom', 1.0, 'Своё', 'Custom'),)
        config = models.Config(effects=custom)
        self.assertEqual(core.roll_effect_id(SeqRandom([0.5]), config), 'custom')
        self.assertEqual(config.effect_ids(), ('custom',))
        self.assertIsNone(config.effect_by_id('sneeze'))
        self.assertEqual(config.effect_by_id('custom').title_ru, 'Своё')


class FreezeTimerTests(unittest.TestCase):
    def test_unfrozen_gets_full_duration(self):
        self.assertEqual(core.freeze_timer_after_freeze(None, NOW, 30), NOW + 30)

    def test_expired_freeze_starts_anew(self):
        self.assertEqual(core.freeze_timer_after_freeze(NOW - 1, NOW, 30), NOW + 30)
        self.assertEqual(core.freeze_timer_after_freeze(NOW, NOW, 30), NOW + 30)

    def test_stronger_effect_extends_by_difference(self):
        old_end = NOW + 20
        # Осталось 20 с, новый эффект 30 с → old_end + (30 - 20).
        self.assertEqual(core.freeze_timer_after_freeze(old_end, NOW, 30),
                         old_end + 10)
        self.assertEqual(core.freeze_timer_after_freeze(old_end, NOW, 30), NOW + 30)

    def test_weaker_or_equal_effect_does_nothing(self):
        old_end = NOW + 120
        self.assertEqual(core.freeze_timer_after_freeze(old_end, NOW, 30), old_end)
        self.assertEqual(core.freeze_timer_after_freeze(old_end, NOW, 120), old_end)

    def test_custom_freeze_duration_parameter(self):
        self.assertEqual(core.freeze_timer_after_freeze(None, NOW, 90), NOW + 90)
        old_end = NOW + 60
        self.assertEqual(core.freeze_timer_after_freeze(old_end, NOW, 90), old_end + 30)


class FreezeResolutionTests(unittest.TestCase):
    def test_freeze_sets_timer_effect_energy_xp_and_cooldown(self):
        caster, target = make_pair()
        rng = SeqRandom([0.0])
        resolution = core.resolve_throw(caster, target, models.Outcome.FREEZE, NOW, rng,
                                        config=models.Config(effects=(
                                            models.Effect('sneeze', 1.0, 'Чихает', 'Sneeze'),)))
        self.assertIs(resolution.outcome, models.Outcome.FREEZE)
        self.assertEqual(target.frozen_until, NOW + 30)
        self.assertEqual(target.effect, {'id': 'sneeze', 'since': NOW,
                                         'until': NOW + 6 * 3600})
        self.assertEqual(caster.energy, 2)           # 1 за «Замёрз» + 1 за новый эффект
        self.assertEqual(resolution.energy.total, 2)
        self.assertEqual(resolution.energy.reasons, ['target_unfrozen_freeze', 'effect_new'])
        self.assertEqual(caster.seasonal_xp, 10)
        self.assertEqual(target.seasonal_xp, 5)
        self.assertEqual(resolution.xp.caster, 10)
        self.assertEqual(resolution.xp.target, 5)
        self.assertEqual(caster.seen_effects, ['sneeze'])
        self.assertEqual(caster.cooldowns, {target.tg_id: NOW})
        self.assertTrue(resolution.cooldown_registered)
        self.assertEqual(target.energy, 0)           # Энергия — только атакующему

    def test_second_freeze_on_frozen_target_gives_only_new_effect_energy(self):
        caster, target = make_pair()
        config = models.Config(effects=(
            models.Effect('sneeze', 1.0, 'Чихает', 'Sneeze'),
            models.Effect('shiver', 1.0, 'Дрожь', 'Shiver'),
        ))
        core.resolve_throw(caster, target, models.Outcome.FREEZE, NOW, SeqRandom([0.0]),
                           config=models.Config(effects=(config.effects[0],)))
        self.assertEqual(target.frozen_until, NOW + 30)
        self.assertEqual(caster.energy, 2)

        # Через 10 с (осталось 20) — «сильнее» (30 > 20): таймер = old_end + 10.
        later = NOW + 10
        rng = SeqRandom([0.9])  # второй эффект 'shiver'
        resolution = core.resolve_throw(caster, target, models.Outcome.FREEZE, later, rng,
                                        config=config)
        self.assertEqual(target.frozen_until, NOW + 40)
        self.assertEqual(target.effect['id'], 'shiver')
        self.assertEqual(target.effect['since'], later)
        self.assertEqual(resolution.energy.total, 1)     # только за новый эффект
        self.assertEqual(resolution.energy.reasons, ['effect_new'])
        self.assertEqual(caster.energy, 3)
        self.assertEqual(caster.seen_effects, ['sneeze', 'shiver'])
        self.assertEqual(target.seasonal_xp, 10)

    def test_repeated_effect_gives_no_energy(self):
        caster, target = make_pair()
        config = models.Config(effects=(models.Effect('sneeze', 1.0, 'Чихает', 'Sneeze'),))
        core.resolve_throw(caster, target, models.Outcome.FREEZE, NOW, SeqRandom([0.0]),
                           config=config)
        caster.energy = 0
        # Заморозка закончилась, но тот же эффект ещё активен на цели.
        later = NOW + 100
        resolution = core.resolve_throw(caster, target, models.Outcome.FREEZE, later,
                                        SeqRandom([0.0]), config=config)
        self.assertEqual(resolution.energy.total, 1)  # только за размороженную цель
        self.assertEqual(resolution.energy.reasons, ['target_unfrozen_freeze'])
        self.assertEqual(caster.energy, 1)
        self.assertEqual(caster.seen_effects, ['sneeze'])

    def test_expired_effect_is_rewarded_again_on_same_target(self):
        caster, target = make_pair()
        config = models.Config(effects=(models.Effect('sneeze', 1, 'Чихает', 'Sneeze'),),
                               effect_duration_seconds=60)
        core.resolve_throw(caster, target, models.Outcome.FREEZE, NOW, SeqRandom([0]), config)
        # Повтор до истечения обновляет срок эффекта, но не даёт бонуса за него.
        repeated = core.resolve_throw(caster, target, models.Outcome.FREEZE,
                                      NOW + 59, SeqRandom([0]), config)
        self.assertEqual(repeated.energy.total, 1)
        # Ровно на границе обновлённого срока эффект больше не активен.
        expired = core.resolve_throw(caster, target, models.Outcome.FREEZE,
                                     NOW + 119, SeqRandom([0]), config)
        self.assertEqual(expired.energy.total, 2)
        self.assertIn('effect_new', expired.energy.reasons)

    def test_effect_bonus_is_based_on_target_not_attacker_history(self):
        caster, target = make_pair()
        other = core.new_profile(777, caster.season_id, NOW)
        config = models.Config(effects=(models.Effect('sneeze', 1, 'Чихает', 'Sneeze'),))
        caster.seen_effects = ['sneeze']  # старый сезонный список не влияет
        first = core.resolve_throw(caster, target, models.Outcome.FREEZE, NOW, SeqRandom([0]), config)
        self.assertEqual(first.energy.total, 2)
        # Второй атакующий не получает бонус за тот же действующий эффект.
        second = core.resolve_throw(other, target, models.Outcome.FREEZE,
                                    NOW + 31, SeqRandom([0]), config)
        self.assertEqual(second.energy.total, 1)
        # Другая цель учитывается независимо.
        another_target = core.new_profile(778, caster.season_id, NOW)
        third = core.resolve_throw(caster, another_target, models.Outcome.FREEZE,
                                   NOW + 32, SeqRandom([0]), config)
        self.assertEqual(third.energy.total, 2)

    def test_different_active_effect_is_rewarded_and_stacks(self):
        caster, target = make_pair()
        sneeze = models.Config(effects=(models.Effect('sneeze', 1, 'Чихает', 'Sneeze'),))
        shiver = models.Config(effects=(models.Effect('shiver', 1, 'Дрожь', 'Shiver'),))
        core.resolve_throw(caster, target, models.Outcome.FREEZE, NOW, SeqRandom([0]), sneeze)
        switched = core.resolve_throw(caster, target, models.Outcome.FREEZE,
                                      NOW + 10, SeqRandom([0]), shiver)
        self.assertEqual(switched.energy.total, 1)  # цель ещё заморожена
        self.assertEqual(target.effect['id'], 'shiver')
        # Разные эффекты складываются в стак, а не заменяют друг друга
        # (решение владельца 2026-12-20).
        self.assertEqual([entry['id'] for entry in target.effects],
                         ['sneeze', 'shiver'])
        # Повтор уже висящего эффекта — дубль в стаке: без бонуса за «новый
        # эффект», но срок этого эффекта продлевается.
        back = core.resolve_throw(caster, target, models.Outcome.FREEZE,
                                  NOW + 20, SeqRandom([0]), sneeze)
        self.assertEqual(back.energy.total, 0)
        self.assertEqual([entry['id'] for entry in target.effects],
                         ['sneeze', 'shiver'])
        refreshed = next(entry for entry in target.effects
                         if entry['id'] == 'sneeze')
        self.assertEqual(refreshed['until'], NOW + 20 + 6 * 3600)
        self.assertEqual(caster.stat('effect_duplicates'), 1)

    def test_effect_stack_caps_at_limit_and_counts_combo(self):
        caster, target = make_pair()
        effects = tuple(models.Effect(f'e{index}', 1, f'Эффект {index}',
                                      f'Effect {index}')
                        for index in range(1, 6))
        config = models.Config(effects=effects)
        resolutions = []
        for index, roll in enumerate((0.1, 0.3, 0.5, 0.7, 0.9)):
            resolutions.append(core.resolve_throw(
                caster, target, models.Outcome.FREEZE, NOW + index * 10,
                SeqRandom([roll]), config=config))
        # Лимит 3: старейшие вытесняются, порядок — хронологический.
        self.assertEqual([entry['id'] for entry in target.effects],
                         ['e3', 'e4', 'e5'])
        # Комбо засчитано ровно один раз — когда стак вырос до полного.
        self.assertEqual(caster.stat('stacks_3'), 1)
        combo = resolutions[2].target.combo_effect_ids
        self.assertEqual(combo, ('e1', 'e2', 'e3'))
        self.assertEqual(resolutions[3].target.combo_effect_ids, ())
        # Все эффекты разные — дежавю не было.
        self.assertEqual(caster.stat('effect_duplicates'), 0)

    def test_weaker_effect_on_frozen_target_changes_nothing(self):
        caster, target = make_pair()
        target.frozen_until = NOW + 120  # осталось больше базовых 30 с
        target.effect = {'id': 'frost', 'since': NOW - 10, 'until': NOW + 6 * 3600}
        target.seasonal_xp = 7
        resolution = core.resolve_throw(caster, target, models.Outcome.FREEZE, NOW,
                                        SeqRandom([0.0]))
        self.assertFalse(resolution.target.applied)
        # Решение владельца 2026-12-16: слабое/равное попадание по замороженной
        # цели (applied=False) не даёт опыта ни бросающему, ни цели.
        self.assertEqual(resolution.target.xp.caster, 0)
        self.assertEqual(resolution.target.xp.target, 0)
        self.assertEqual(resolution.xp.caster, 0)
        self.assertEqual(resolution.xp.target, 0)
        self.assertEqual(target.frozen_until, NOW + 120)
        self.assertEqual(target.effect['id'], 'frost')
        self.assertEqual(target.seasonal_xp, 7)
        self.assertEqual(caster.energy, 0)
        self.assertEqual(caster.seasonal_xp, 0)
        self.assertEqual(caster.seen_effects, [])
        self.assertEqual(target.frozen_until, resolution.target.frozen_until_after)

    def test_frozen_target_hit_after_expiry_gets_fresh_timer(self):
        caster, target = make_pair()
        target.frozen_until = NOW - 1
        resolution = core.resolve_throw(caster, target, models.Outcome.FREEZE, NOW,
                                        SeqRandom([0.0]))
        self.assertTrue(resolution.target.applied)
        self.assertEqual(target.frozen_until, NOW + 30)
        self.assertEqual(resolution.energy.total, 2)

    def test_custom_config_parameters_drive_freeze_and_xp(self):
        caster, target = make_pair()
        config = models.Config(base_freeze_seconds=90, xp_attacker=20, xp_target=7,
                               energy_per_freeze=3, energy_new_effect_bonus=4,
                               effect_duration_seconds=60)
        resolution = core.resolve_throw(caster, target, models.Outcome.FREEZE, NOW,
                                        SeqRandom([0.0]), config=config)
        self.assertEqual(target.frozen_until, NOW + 90)
        self.assertEqual(target.effect['until'], NOW + 60)
        self.assertEqual(resolution.energy.total, 7)
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp), (20, 7))


class MissAndDodgeTests(unittest.TestCase):
    def test_miss_changes_nothing_and_registers_no_cooldown(self):
        caster, target = make_pair()
        resolution = core.resolve_throw(caster, target, models.Outcome.MISS, NOW,
                                        SeqRandom([]))
        self.assertIs(resolution.outcome, models.Outcome.MISS)
        self.assertEqual(caster.cooldowns, {})
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp), (0, 0))
        self.assertEqual((caster.energy, target.energy), (0, 0))
        self.assertIsNone(target.frozen_until)
        self.assertFalse(resolution.cooldown_registered)

    def test_dodge_without_chat_gives_only_10_and_5(self):
        caster, target = make_pair()
        resolution = core.resolve_throw(caster, target, models.Outcome.DODGE, NOW,
                                        SeqRandom([]), chat_participants=None)
        self.assertIs(resolution.outcome, models.Outcome.DODGE)
        self.assertIsNone(resolution.dodge_target_id)
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp), (10, 5))
        self.assertEqual(resolution.energy.total, 0)
        self.assertEqual(caster.cooldowns, {})
        self.assertEqual(caster.seen_effects, [])

    def test_dodge_in_private_chat_even_with_caster_listed(self):
        caster, target = make_pair()
        resolution = core.resolve_throw(caster, target, models.Outcome.DODGE, NOW,
                                        SeqRandom([]), chat_participants=[caster, target])
        # Кроме исходной цели и атакующего никого нет — второго попадания нет.
        self.assertIsNone(resolution.dodge_target_id)
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp), (10, 5))

    def test_dodge_redirects_to_random_third_party_and_freezes(self):
        caster, target = make_pair()
        third = core.create_profile(3, NOW)
        fourth = core.create_profile(4, NOW)
        participants = [caster, target, fourth, third]
        # random(): исход уворота у случайной цели (0.0 → «Замёрз»), затем эффект (0.0).
        rng = SeqRandom([0.0, 0.0], choices=[third])
        resolution = core.resolve_throw(caster, target, models.Outcome.DODGE, NOW, rng,
                                        chat_participants=participants)
        self.assertIs(resolution.outcome, models.Outcome.DODGE)
        self.assertEqual(resolution.dodge_target_id, third.tg_id)
        self.assertIs(resolution.dodge_target.outcome, models.Outcome.FREEZE)
        self.assertEqual(third.frozen_until, NOW + 30)
        self.assertIsNotNone(third.effect)
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp, third.seasonal_xp),
                         (10, 5, 5))
        self.assertEqual(fourth.seasonal_xp, 0)
        # Случайная цель была разморожена и получила новый эффект → 2 Энергии атакующему.
        self.assertEqual(caster.energy, 2)
        self.assertEqual(resolution.energy.total, 2)
        self.assertIn(third.tg_id, resolution.xp.others)
        self.assertEqual(resolution.xp.others[third.tg_id], 5)
        self.assertEqual(caster.cooldowns, {})  # уворот кулдаун не регистрирует
        self.assertEqual(target.frozen_until, None)

    def test_dodge_redirect_miss_gives_only_xp(self):
        caster, target = make_pair()
        third = core.create_profile(3, NOW)
        rng = SeqRandom([0.7], choices=[third])  # 0.7 → промах у случайной цели
        resolution = core.resolve_throw(caster, target, models.Outcome.DODGE, NOW, rng,
                                        chat_participants=[caster, target, third])
        self.assertIs(resolution.dodge_target.outcome, models.Outcome.MISS)
        self.assertEqual(third.seasonal_xp, 5)
        self.assertEqual(caster.energy, 0)
        self.assertIsNone(third.frozen_until)

    def test_dodge_redirect_freezes_already_frozen_third_without_energy(self):
        caster, target = make_pair()
        third = core.create_profile(3, NOW)
        third.frozen_until = NOW + 100
        rng = SeqRandom([0.0, 0.0], choices=[third])
        resolution = core.resolve_throw(caster, target, models.Outcome.DODGE, NOW, rng,
                                        chat_participants=[caster, target, third])
        self.assertEqual(resolution.dodge_target_id, third.tg_id)
        self.assertFalse(resolution.dodge_target.applied)
        self.assertEqual(caster.energy, 0)
        self.assertEqual(third.seasonal_xp, 5)

    def test_dodge_redirect_counter_does_not_chain(self):
        caster, target = make_pair()
        third = core.create_profile(3, NOW)
        # random(): исход у случайной цели (0.99 → контратака), затем исход контр-снежка
        # (0.0 → «Замёрз»), затем эффект (0.0).
        rng = SeqRandom([0.99, 0.0, 0.0], choices=[third])
        resolution = core.resolve_throw(caster, target, models.Outcome.DODGE, NOW, rng,
                                        chat_participants=[caster, target, third])
        self.assertIs(resolution.dodge_target.outcome, models.Outcome.COUNTER)
        self.assertIs(resolution.counter_outcome, models.Outcome.FREEZE)
        self.assertEqual(caster.frozen_until, NOW + 30)  # контр-снежок попал в бросавшего
        self.assertEqual(third.seasonal_xp, 5 + 10)      # +5 за уворот и +10 за контр-снежок
        self.assertEqual(caster.seasonal_xp, 10 + 5)     # +10 за бросок и +5 как цели
        self.assertEqual(third.seen_effects, ['sneeze'])  # эффект видел контр-атакующий
        self.assertEqual(caster.seen_effects, [])
        self.assertEqual(third.energy, 2)                 # 1 + 1 за новый эффект
        self.assertEqual(resolution.counter_xp.caster, 10)
        self.assertEqual(resolution.counter_xp.target, 5)


class CounterTests(unittest.TestCase):
    def test_counter_freeze_hits_attacker(self):
        caster, target = make_pair()
        # Контр-снежок: 0.0 → «Замёрз», 0.0 → эффект 'sneeze'.
        resolution = core.resolve_throw(caster, target, models.Outcome.COUNTER, NOW,
                                        SeqRandom([0.0, 0.0]))
        self.assertIs(resolution.outcome, models.Outcome.COUNTER)
        self.assertIs(resolution.counter_outcome, models.Outcome.FREEZE)
        self.assertEqual(caster.frozen_until, NOW + 30)
        self.assertIsNotNone(caster.effect)
        self.assertIsNone(target.frozen_until)
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp), (5, 10))
        self.assertEqual(resolution.xp.caster, 5)   # атакующий — цель контр-снежка
        self.assertEqual(resolution.xp.target, 10)  # цель бросала контр-снежок
        self.assertEqual(target.energy, 2)          # Энергия — контр-атакующему
        self.assertEqual(caster.energy, 0)
        self.assertEqual(caster.cooldowns, {})      # контратака кулдаун не регистрирует
        self.assertEqual(target.cooldowns, {})      # и контр-снежок тоже

    def test_counter_miss_gives_no_xp(self):
        caster, target = make_pair()
        resolution = core.resolve_throw(caster, target, models.Outcome.COUNTER, NOW,
                                        SeqRandom([0.7]))
        self.assertIs(resolution.counter_outcome, models.Outcome.MISS)
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp), (0, 0))
        self.assertEqual((caster.energy, target.energy), (0, 0))

    def test_counter_on_counter_is_blocked_depth_one(self):
        caster, target = make_pair()
        rng = SeqRandom([0.99])  # «контратака» на контр-снежке
        resolution = core.resolve_throw(caster, target, models.Outcome.COUNTER, NOW, rng)
        self.assertIs(resolution.counter_outcome, models.Outcome.MISS)  # «отбит/пусто»
        self.assertEqual(rng.calls, 1)  # второй снежок не разыгрывался
        self.assertIsNone(caster.frozen_until)
        self.assertIsNone(target.frozen_until)
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp), (0, 0))

    def test_counter_dodge_has_no_third_target(self):
        caster, target = make_pair()
        third = core.create_profile(3, NOW)
        rng = SeqRandom([0.92])  # «уворот» на контр-снежке
        resolution = core.resolve_throw(caster, target, models.Outcome.COUNTER, NOW, rng,
                                        chat_participants=[caster, target, third])
        self.assertIs(resolution.counter_outcome, models.Outcome.DODGE)
        self.assertIsNone(resolution.dodge_target_id)
        self.assertEqual(third.seasonal_xp, 0)
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp), (5, 10))
        self.assertEqual(rng.calls, 1)

    def test_free_counter_throw_helper(self):
        thrower, victim = make_pair()
        resolution = core.free_counter_throw(thrower, victim, NOW, SeqRandom([0.0, 0.0]))
        self.assertEqual(victim.frozen_until, NOW + 30)
        self.assertEqual(victim.seasonal_xp, 5)
        self.assertEqual(thrower.seasonal_xp, 10)
        self.assertEqual(thrower.energy, 2)
        self.assertEqual(resolution.xp.caster, 10)
        self.assertEqual(resolution.xp.target, 5)


class SalvoTests(unittest.TestCase):
    def test_roll_salvo_stops_rolling_after_first_result(self):
        rng = SeqRandom([0.7, 0.7, 0.0])
        outcomes = core.roll_salvo_outcomes(rng, 5)
        self.assertEqual(outcomes, [models.Outcome.MISS, models.Outcome.MISS,
                                    models.Outcome.FREEZE, models.Outcome.MISS,
                                    models.Outcome.MISS])
        self.assertEqual(rng.calls, 3)  # хвост серии не разыгрывался

    def test_all_miss_salvo_consumes_everything_nothing_happens(self):
        caster, target = make_pair()
        rng = SeqRandom([0.7, 0.7, 0.7])
        resolution = core.run_salvo(caster, target, NOW, rng, count=3)
        self.assertIs(resolution.outcome, models.Outcome.MISS)
        self.assertEqual(rng.calls, 3)
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp), (0, 0))
        self.assertEqual(caster.energy, 0)
        self.assertEqual(caster.cooldowns, {})
        self.assertIsNone(target.frozen_until)

    def test_salvo_ends_on_first_result_and_rewards_once(self):
        caster, target = make_pair()
        config = models.Config(effects=(models.Effect('sneeze', 1.0, 'Чихает', 'Sneeze'),))
        rng = SeqRandom([0.7, 0.0, 0.0])
        resolution = core.run_salvo(caster, target, NOW, rng, count=10, config=config)
        self.assertIs(resolution.outcome, models.Outcome.FREEZE)
        self.assertEqual(rng.calls, 3)  # промах, «Замёрз», эффект; остальные 7 — впустую
        self.assertEqual(caster.energy, 2)  # один раз за серию
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp), (10, 5))
        self.assertEqual(caster.seen_effects, ['sneeze'])
        self.assertEqual(target.frozen_until, NOW + 30)
        self.assertEqual(caster.cooldowns, {target.tg_id: NOW})

    def test_salvo_can_end_with_dodge(self):
        caster, target = make_pair()
        third = core.create_profile(3, NOW)
        rng = SeqRandom([0.7, 0.92, 0.0, 0.0], choices=[third])
        resolution = core.run_salvo(caster, target, NOW, rng, count=5,
                                    chat_participants=[caster, target, third])
        self.assertIs(resolution.outcome, models.Outcome.DODGE)
        self.assertEqual(resolution.dodge_target_id, third.tg_id)
        self.assertEqual((caster.seasonal_xp, target.seasonal_xp, third.seasonal_xp),
                         (10, 5, 5))
        self.assertEqual(caster.cooldowns, {})

    def test_salvo_size_validation(self):
        caster, target = make_pair()
        for bad in (0, -1, 11):
            with self.assertRaises(models.InvalidCommand):
                core.run_salvo(caster, target, NOW, SeqRandom([]), count=bad)

    def test_self_throw_is_forbidden_for_all_methods(self):
        caster, _ = make_pair()
        with self.assertRaises(models.InvalidCommand) as ctx:
            core.run_single(caster, caster, NOW, SeqRandom([]))
        self.assertEqual(ctx.exception.code, 'self_throw')
        with self.assertRaises(models.InvalidCommand):
            core.run_salvo(caster, caster, NOW, SeqRandom([]), count=2)
        with self.assertRaises(models.InvalidCommand):
            core.resolve_throw(caster, caster, models.Outcome.FREEZE, NOW, SeqRandom([]))

    def test_off_season_throws_are_rejected(self):
        caster, target = make_pair()
        off = ts(2026, 6, 1)
        with self.assertRaises(models.SeasonClosed):
            core.run_single(caster, target, off, SeqRandom([]))
        with self.assertRaises(models.SeasonClosed):
            core.resolve_throw(caster, target, models.Outcome.FREEZE, off, SeqRandom([]))
        with self.assertRaises(models.SeasonClosed):
            core.run_salvo(caster, target, off, SeqRandom([]), count=2)


class TargetSelectionTests(unittest.TestCase):
    def setUp(self):
        self.caster = core.create_profile(1, NOW)
        self.caster.seasonal_xp = 100
        self.weak = core.create_profile(2, NOW)
        self.weak.seasonal_xp = 50
        self.equal = core.create_profile(3, NOW)
        self.equal.seasonal_xp = 100
        self.strong = core.create_profile(4, NOW)
        self.strong.seasonal_xp = 150

    def test_relation_filter(self):
        self.assertEqual(models.relation_from_token('меньше'), models.RELATION_LESS)
        self.assertEqual(models.relation_from_token('LESS'), models.RELATION_LESS)
        self.assertEqual(models.relation_from_token('больше'), models.RELATION_MORE)
        self.assertEqual(models.relation_from_token('='), models.RELATION_EQUAL)
        self.assertIsNone(models.relation_from_token(None))
        with self.assertRaises(models.InvalidCommand):
            models.relation_from_token('сильнее')
        self.assertTrue(models.xp_matches_relation(50, 100, 'less'))
        self.assertFalse(models.xp_matches_relation(100, 100, 'less'))
        self.assertTrue(models.xp_matches_relation(100, 100, 'equal'))
        self.assertTrue(models.xp_matches_relation(150, 100, 'more'))
        self.assertTrue(models.xp_matches_relation(150, 100, None))

    def test_filter_targets_excludes_self_and_applies_relation(self):
        everyone = [self.caster, self.weak, self.equal, self.strong]
        ids = [p.tg_id for p in models.filter_targets(everyone, self.caster, 'less')]
        self.assertEqual(ids, [2])
        ids = [p.tg_id for p in models.filter_targets(everyone, self.caster, 'more')]
        self.assertEqual(ids, [4])
        ids = [p.tg_id for p in models.filter_targets(everyone, self.caster, 'equal')]
        self.assertEqual(ids, [3])

    def test_filter_targets_excludes_frozen_when_asked(self):
        self.weak.frozen_until = NOW + 30
        everyone = [self.caster, self.weak, self.equal]
        ids = [p.tg_id for p in models.filter_targets(everyone, self.caster,
                                                      exclude_frozen_at=NOW)]
        self.assertEqual(ids, [3])
        ids = [p.tg_id for p in models.filter_targets(everyone, self.caster,
                                                      exclude_frozen_at=NOW + 31)]
        self.assertEqual(ids, [2, 3])

    def test_random_target_is_unfrozen_and_matches_relation(self):
        self.weak.frozen_until = NOW + 30
        self.strong.frozen_until = NOW + 30
        everyone = [self.caster, self.weak, self.equal, self.strong]
        rng = SeqRandom([])
        picked = core.select_random_target(self.caster, everyone, NOW, rng)
        self.assertEqual(picked.tg_id, 3)  # разморожен и не сам
        self.assertIsNone(core.select_random_target(self.caster, [self.caster], NOW, rng))
        # С фильтром «меньше» единственный слабый кандидат заморожен → цели нет.
        self.assertIsNone(core.select_random_target(self.caster, everyone, NOW, rng,
                                                    relation='less'))

    def test_choose_random_target_alias(self):
        everyone = [self.caster, self.weak, self.equal]
        picked = core.choose_random_target(everyone, self.caster, NOW, SeqRandom([]))
        self.assertEqual(picked.tg_id, 2)


class MassChatTests(unittest.TestCase):
    def setUp(self):
        self.caster = core.create_profile(1, NOW)
        self.caster.seasonal_xp = 100
        self.others = [core.create_profile(i, NOW) for i in range(2, 7)]

    def test_select_excludes_caster_cooldown_and_allows_frozen(self):
        self.caster.cooldowns = {2: NOW - 60}  # кулдаун активен
        self.others[1].frozen_until = NOW + 30  # id=3 заморожен, но допустим
        picked = core.select_mass_chat_targets(
            self.caster, [self.caster, *self.others], 5, NOW, SeqRandom([]),
            config=models.Config(chat_max=5))
        ids = [p.tg_id for p in picked]
        self.assertEqual(len(ids), 4)  # 2 исключён по кулдауну; 3 разрешён замороженным
        self.assertNotIn(1, ids)
        self.assertNotIn(2, ids)
        self.assertIn(3, ids)

    def test_count_validation_and_partial_pool(self):
        with self.assertRaises(models.InvalidCommand):
            core.select_mass_chat_targets(self.caster, self.others, 6, NOW, SeqRandom([]),
                                          config=models.Config(chat_max=5))
        with self.assertRaises(models.InvalidCommand):
            core.select_mass_chat_targets(self.caster, self.others, 0, NOW, SeqRandom([]))
        picked = core.select_mass_chat_targets(self.caster, self.others[:2], 5, NOW,
                                               SeqRandom([]), config=models.Config(chat_max=5))
        self.assertEqual(len(picked), 2)

    def test_select_respects_xp_relation(self):
        for profile in self.others:
            profile.seasonal_xp = 50
        self.others[-1].seasonal_xp = 200
        picked = core.select_mass_chat_targets(self.caster, self.others, 5, NOW,
                                               SeqRandom([]), relation='more',
                                               config=models.Config(chat_max=5))
        self.assertEqual([p.tg_id for p in picked], [6])

    def test_run_mass_chat_grants_energy_without_cooldown(self):
        target_a, target_b = self.others[0], self.others[1]
        rng = SeqRandom([0.0, 0.0, 0.0, 0.0])  # оба «Замёрз» + эффект
        result = core.run_mass_chat(self.caster, [target_a, target_b], NOW, rng)
        self.assertEqual([tg for tg, _ in result.targets],
                         [target_a.tg_id, target_b.tg_id])
        for _, resolution in result.targets:
            self.assertIs(resolution.outcome, models.Outcome.FREEZE)
        self.assertEqual([r.energy.total for _, r in result.targets], [2, 2])
        self.assertEqual(self.caster.energy, 4)
        self.assertEqual(self.caster.cooldowns, {})
        self.assertEqual(self.caster.seasonal_xp, 100 + 20)
        self.assertEqual(target_a.seasonal_xp, 5)
        self.assertEqual(target_b.seasonal_xp, 5)
        self.assertEqual(target_a.frozen_until, NOW + 30)
        self.assertEqual(target_b.frozen_until, NOW + 30)
        self.assertEqual(self.caster.seen_effects, ['sneeze'])  # не дублируется

    def test_run_mass_chat_skips_caster(self):
        rng = SeqRandom([0.7])
        result = core.run_mass_chat(self.caster, [self.caster, self.others[0]], NOW, rng)
        self.assertEqual([tg for tg, _ in result.targets], [self.others[0].tg_id])


class StockAndCooldownGuardTests(unittest.TestCase):
    def test_check_stock_catches_up_production_and_raises(self):
        profile = core.create_profile(1, NOW)
        profile.stock = 0
        profile.last_production_at = NOW
        self.assertEqual(core.check_stock(profile, 1, NOW + 3600), 1)
        self.assertEqual(profile.stock, 1)
        with self.assertRaises(models.InsufficientStock) as ctx:
            core.check_stock(profile, 2, NOW + 3600)
        self.assertEqual(ctx.exception.stock, 1)
        self.assertEqual(ctx.exception.needed, 2)

    def test_spend_stock_decrements(self):
        profile = core.create_profile(1, NOW)
        self.assertEqual(core.spend_stock(profile, 2, NOW), 1)
        self.assertEqual(profile.stock, 1)
        with self.assertRaises(models.InsufficientStock):
            core.spend_stock(profile, 2, NOW)
        self.assertEqual(profile.stock, 1)  # при нехватке запас не тронут

    def test_frozen_cannot_start_throw(self):
        profile = core.create_profile(1, NOW)
        core.ensure_can_throw(profile, NOW)
        profile.frozen_until = NOW + 30
        with self.assertRaises(models.InvalidCommand) as ctx:
            core.ensure_can_throw(profile, NOW + 10)
        self.assertEqual(ctx.exception.code, 'frozen')
        core.ensure_can_throw(profile, NOW + 30)  # заморозка истекла

    def test_cooldown_remaining_and_guard(self):
        caster, target = make_pair()
        caster.cooldowns = {target.tg_id: NOW}
        self.assertEqual(core.cooldown_remaining(caster, target.tg_id, NOW), 12 * 3600)
        self.assertEqual(core.cooldown_remaining(caster, target.tg_id, NOW + 43200),
                         12 * 3600 - 43200)
        self.assertEqual(core.cooldown_remaining(caster, target.tg_id, NOW + 12 * 3600), 0)
        self.assertEqual(core.cooldown_remaining(caster, 999, NOW), 0)
        with self.assertRaises(models.CooldownActive) as ctx:
            core.ensure_not_on_cooldown(caster, target.tg_id, NOW + 60)
        self.assertEqual(ctx.exception.remaining, 12 * 3600 - 60)
        core.ensure_not_on_cooldown(caster, target.tg_id, NOW + 12 * 3600)

    def test_custom_cooldown_seconds(self):
        caster, target = make_pair()
        caster.cooldowns = {target.tg_id: NOW}
        config = models.Config(cooldown_seconds=60)
        self.assertEqual(core.cooldown_remaining(caster, target.tg_id, NOW + 30, config), 30)
        self.assertEqual(core.cooldown_remaining(caster, target.tg_id, NOW + 60, config), 0)


class AggregateHelperTests(unittest.TestCase):
    def test_compute_energy(self):
        self.assertEqual(core.compute_energy(models.Outcome.FREEZE,
                                             target_was_frozen=False).total, 1)
        result = core.compute_energy(models.Outcome.FREEZE, target_was_frozen=False,
                                     effect_is_new=True)
        self.assertEqual(result.total, 2)
        self.assertEqual(result.reasons, ['target_unfrozen_freeze', 'effect_new'])
        self.assertEqual(core.compute_energy(models.Outcome.FREEZE,
                                             target_was_frozen=True).total, 0)
        for outcome in (models.Outcome.MISS, models.Outcome.DODGE, models.Outcome.COUNTER):
            self.assertEqual(core.compute_energy(outcome, target_was_frozen=False,
                                                 effect_is_new=True).total, 0)

    def test_compute_xp(self):
        xp = core.compute_xp(models.Outcome.FREEZE)
        self.assertEqual((xp.caster, xp.target), (10, 5))
        for outcome in (models.Outcome.MISS, models.Outcome.DODGE, models.Outcome.COUNTER):
            xp = core.compute_xp(outcome)
            self.assertEqual((xp.caster, xp.target), (0, 0))

    def test_ranked_targets_are_ordered_by_tg_id(self):
        profiles = [core.create_profile(i, NOW) for i in (5, 2, 9)]
        self.assertEqual([p.tg_id for p in core.ranked_targets(profiles)], [2, 5, 9])


class ProfileSerializationTests(unittest.TestCase):
    def test_roundtrip_through_document(self):
        profile = core.create_profile(77, NOW, language='en', username='u',
                                      display_name='U')
        profile.stock = 4
        profile.frozen_until = NOW + 30
        profile.effect = {'id': 'sneeze', 'since': NOW, 'until': NOW + 21600}
        profile.manual_craft = {'started_at': NOW, 'duration_ms': 900000}
        profile.cooldowns = {5: NOW, 6: NOW + 1}
        profile.seen_effects = ['sneeze']
        profile.upgrades = {'workshop': {'level': 1, 'energy_spent': 3}}
        profile.seasonal_xp = 15
        profile.energy = 4
        document = profile.to_document()
        self.assertEqual(document['cooldowns'], {'5': NOW, '6': NOW + 1})
        restored = models.Profile.from_document(document)
        self.assertEqual(restored.tg_id, 77)
        self.assertEqual(restored.language, 'en')
        self.assertEqual(restored.stock, 4)
        self.assertEqual(restored.frozen_until, NOW + 30)
        self.assertEqual(restored.effect, profile.effect)
        self.assertEqual(restored.manual_craft, profile.manual_craft)
        self.assertEqual(restored.cooldowns, {5: NOW, 6: NOW + 1})
        self.assertEqual(restored.seen_effects, ['sneeze'])
        self.assertEqual(restored.upgrades, {'workshop': {'level': 1, 'energy_spent': 3}})
        self.assertEqual((restored.seasonal_xp, restored.energy), (15, 4))

    def test_legacy_single_effect_document_migrates_to_stack(self):
        document = models.new_profile(3, 2026, NOW).to_document()
        document.pop('effects', None)
        document['effect'] = {'id': 'sneeze', 'since': 1.0, 'until': 2.0}
        profile = models.Profile.from_document(document)
        self.assertEqual([entry['id'] for entry in profile.effects], ['sneeze'])
        self.assertEqual(profile.effect['id'], 'sneeze')
        # Новый документ пишет и стак, и старый ключ.
        profile.effects.append({'id': 'shiver', 'since': 3.0, 'until': 4.0})
        saved = profile.to_document()
        self.assertEqual(len(saved['effects']), 2)
        self.assertEqual(saved['effect']['id'], 'shiver')

    def test_from_document_ignores_unknown_fields(self):
        document = {'tg_id': 1, 'season_id': 2025, 'stock': 2, '_id': 'x', 'extra': True}
        profile = models.Profile.from_document(document)
        self.assertEqual((profile.tg_id, profile.stock), (1, 2))
        self.assertEqual(profile.upgrades, {})
        self.assertEqual(profile.cooldowns, {})

    def test_copy_is_independent(self):
        profile = core.create_profile(1, NOW)
        profile.cooldowns = {2: NOW}
        profile.seen_effects = ['sneeze']
        profile.upgrades = {'workshop': {'level': 1}}
        clone = profile.copy()
        clone.cooldowns[3] = NOW
        clone.seen_effects.append('shiver')
        clone.upgrades['workshop']['level'] = 2
        self.assertEqual(profile.cooldowns, {2: NOW})
        self.assertEqual(profile.seen_effects, ['sneeze'])
        self.assertEqual(profile.upgrades['workshop']['level'], 1)

    def test_active_effect_respects_until(self):
        profile = core.create_profile(1, NOW)
        profile.effect = {'id': 'sneeze', 'since': NOW, 'until': NOW + 100}
        self.assertEqual(profile.active_effect(NOW + 50)['id'], 'sneeze')
        self.assertIsNone(profile.active_effect(NOW + 100))

    def test_public_api_exports(self):
        for name in ('Outcome', 'Profile', 'Config', 'DEFAULT_EFFECTS',
                     'run_single', 'run_salvo', 'run_mass_chat', 'resolve_throw',
                     'select_mass_chat_targets', 'select_random_target',
                     'apply_production', 'start_manual_craft', 'warm_profile',
                     'check_stock', 'spend_stock', 'season_id_for'):
            self.assertTrue(hasattr(snowball, name), name)
        self.assertEqual(models.UPGRADE_BRANCHES, (
            'warehouse', 'workshop', 'range', 'polygon', 'press', 'heater', 'walls'))
        self.assertEqual(models.OUTCOME_SEVERITY[models.Outcome.FREEZE], 3)
        self.assertFalse(models.Outcome.MISS.is_hit())
        self.assertTrue(models.Outcome.FREEZE.is_hit())


class UpgradeEconomyTests(unittest.TestCase):
    """Дизайн v3 (утверждено 2026-12-16): ветки, шаги, цены, эффекты, стройка."""

    def test_tables_shapes_and_monotone_gains(self):
        self.assertEqual(models.UPGRADE_LEVEL_SHAPE, (3, 4, 5, 6, 7))
        self.assertEqual(models.UPGRADE_LEVEL_ENDS, (3, 7, 12, 18, 25))
        self.assertEqual(models.UPGRADE_STEPS, 25)
        for branch in models.UPGRADE_BRANCHES:
            gains = models.UPGRADE_STEP_GAINS[branch]
            self.assertEqual(len(gains), 25, branch)
            for index in range(24):
                self.assertGreaterEqual(gains[index], gains[index + 1],
                                        f'{branch}: прирост должен убывать')
        self.assertEqual(len(models.UPGRADE_STEP_PRICES), 25)
        prices = models.UPGRADE_STEP_PRICES
        self.assertTrue(all(prices[i] < prices[i + 1] for i in range(24)))
        self.assertEqual(sum(prices), 576)
        self.assertEqual(sum(prices) * len(models.UPGRADE_BRANCHES), 4032)

    def test_level_totals_match_approved_design(self):
        bases = {'warehouse': 5, 'workshop': 100, 'range': 65,
                 'press': 30, 'heater': 0, 'walls': 0}
        totals = {
            'warehouse': [16, 24, 29, 35, 42],
            'workshop': [290, 385, 428, 450, 464],
            'range': [75, 80.5, 83.5, 86.5, 90],
            'press': [119, 192, 231, 250, 260],
            'heater': [48, 84, 102, 111, 118],
            'walls': [10, 15.5, 18.5, 21.5, 25],
        }
        for branch, expected in totals.items():
            for level, value in enumerate(expected, start=1):
                self.assertAlmostEqual(
                    bases[branch] + models.branch_step_gain(
                        branch, models.UPGRADE_LEVEL_ENDS[level - 1]),
                    float(value), msg=f'{branch} L{level}')
        self.assertEqual(models.branch_step_gain('polygon', 25), 25.0)
        self.assertEqual(models.level_for_steps(0), 0)
        self.assertEqual(models.level_for_steps(3), 1)
        self.assertEqual(models.level_for_steps(7), 2)
        self.assertEqual(models.level_for_steps(25), 5)

    def test_price_ladder_totals_per_level(self):
        cum = 0
        expected = [12, 30, 67, 148, 319]
        for level, end in enumerate(models.UPGRADE_LEVEL_ENDS, start=1):
            level_sum = sum(models.UPGRADE_STEP_PRICES[sum(models.UPGRADE_LEVEL_SHAPE[:level - 1]):end])
            self.assertEqual(level_sum, expected[level - 1])
            cum += level_sum
        self.assertEqual(cum, 576)
        self.assertIsNone(models.branch_step_price(25))
        self.assertEqual(models.branch_step_price(0), 3)

    def test_build_hours_for_level_jumps(self):
        self.assertEqual([models.build_hours_for_step(step) for step in (1, 2, 3, 4, 7, 12, 18, 25)],
                         [0, 0, 2.0, 0, 6.0, 12.0, 24.0, 48.0])
        self.assertTrue(models.is_level_end_step(3))
        self.assertFalse(models.is_level_end_step(4))

    def test_base_effect_helpers_at_start(self):
        profile = core.create_profile(1, NOW)
        self.assertEqual(models.effective_capacity(models.DEFAULT_CONFIG, profile), 5)
        self.assertAlmostEqual(models.effective_production_rate(models.DEFAULT_CONFIG, profile),
                               1.0 / 3600.0)
        self.assertEqual(models.effective_freeze_seconds(models.DEFAULT_CONFIG, profile, profile), 30)
        self.assertEqual(models.freeze_chance_for(models.DEFAULT_CONFIG, profile, profile), 65.0)
        weights = models.outcome_weights_for(models.DEFAULT_CONFIG, profile, profile)
        self.assertEqual(weights, {models.Outcome.FREEZE: 65.0, models.Outcome.MISS: 25.0,
                                   models.Outcome.DODGE: 5.0, models.Outcome.COUNTER: 5.0})

    def _profile_with(self, **branches):
        profile = core.create_profile(1, NOW)
        profile.upgrades = {branch: {'level': steps, 'energy_spent': 0}
                            for branch, steps in branches.items()}
        return profile

    def test_warehouse_and_workshop_scale_capacity_and_rate(self):
        profile = self._profile_with(warehouse=3, workshop=3)
        config = models.DEFAULT_CONFIG
        self.assertEqual(models.effective_capacity(config, profile), 16)
        self.assertAlmostEqual(models.effective_production_rate(config, profile),
                               (1.0 / 3600.0) * 2.9)
        # 10 часов с Мастерской I: 2.9/ч * 10 = 29 снежков, но склад 16.
        profile.stock = 0
        profile.last_production_at = NOW
        produced = core.apply_production(profile, NOW + 10 * 3600, config)
        self.assertEqual(produced, 16)
        self.assertEqual(profile.stock, 16)

    def test_range_and_walls_change_freeze_chance_within_bounds(self):
        attacker = self._profile_with(range=3)
        defender = self._profile_with(walls=3)
        config = models.DEFAULT_CONFIG
        self.assertEqual(models.freeze_chance_for(config, attacker, defender), 65.0)  # +10 −10
        self.assertEqual(models.freeze_chance_for(config, attacker, None), 75.0)
        self.assertEqual(models.freeze_chance_for(config, None, defender), 55.0)
        weights = models.outcome_weights_for(config, attacker, None)
        self.assertEqual(weights[models.Outcome.MISS], 100 - 75 - 10)
        self.assertEqual(weights[models.Outcome.DODGE], 5.0)
        self.assertEqual(weights[models.Outcome.COUNTER], 5.0)
        # Пределы 40–90%: экстремальные значения обрезаются.
        attacker.upgrades['range'] = {'level': 25, 'energy_spent': 576}
        self.assertEqual(models.freeze_chance_for(config, attacker, None), 90.0)
        defender.upgrades['walls'] = {'level': 25, 'energy_spent': 576}
        self.assertEqual(models.freeze_chance_for(config, None, defender), 40.0)

    def test_press_and_heater_change_freeze_duration_with_floor(self):
        attacker = self._profile_with(press=3)
        defender = self._profile_with(heater=3)
        config = models.DEFAULT_CONFIG
        self.assertEqual(models.effective_freeze_seconds(config, attacker, None), 119)
        self.assertEqual(models.effective_freeze_seconds(config, None, defender), 10.0)  # 30−48 → 10
        self.assertEqual(models.effective_freeze_seconds(config, attacker, defender), 71.0)
        attacker.upgrades['press'] = {'level': 25, 'energy_spent': 576}
        defender.upgrades['heater'] = {'level': 25, 'energy_spent': 576}
        self.assertEqual(models.effective_freeze_seconds(config, attacker, defender), 142.0)

    def test_freeze_uses_upgraded_duration_and_applies_it(self):
        caster, target = make_pair()
        caster.upgrades = {'press': {'level': 3, 'energy_spent': 12}}
        resolution = core.resolve_throw(caster, target, models.Outcome.FREEZE, NOW,
                                        SeqRandom([0.0]))
        self.assertTrue(resolution.target.applied)
        self.assertEqual(target.frozen_until, NOW + 119)

    def test_defender_heater_reduces_incoming_freeze(self):
        caster, target = make_pair()
        target.upgrades = {'heater': {'level': 3, 'energy_spent': 12}}
        core.resolve_throw(caster, target, models.Outcome.FREEZE, NOW, SeqRandom([0.0]))
        self.assertEqual(target.frozen_until, NOW + 10)  # пол 10 с

    def test_outcome_distribution_respects_upgrades(self):
        caster, target = make_pair()
        caster.upgrades = {'range': {'level': 7, 'energy_spent': 42}}
        target.upgrades = {'walls': {'level': 7, 'energy_spent': 42}}
        weights = models.outcome_weights_for(models.DEFAULT_CONFIG, caster, target)
        self.assertEqual(weights[models.Outcome.FREEZE], 65.0)  # 65 + 15.5 − 15.5
        config = models.Config(effects=(models.Effect('sneeze', 1.0, 'Чихает', 'Sneeze'),))
        rng = SeqRandom([0.0, 0.66, 0.91, 0.96])
        self.assertIs(core.choose_outcome(rng, config, weights=weights), models.Outcome.FREEZE)
        self.assertIs(core.choose_outcome(rng, config, weights=weights), models.Outcome.MISS)
        self.assertIs(core.choose_outcome(rng, config, weights=weights), models.Outcome.DODGE)
        self.assertIs(core.choose_outcome(rng, config, weights=weights), models.Outcome.COUNTER)

    def test_polygon_registry_has_25_new_effects_by_steps(self):
        config = models.DEFAULT_CONFIG
        self.assertEqual(config.polygon_step_count(), 25)
        self.assertEqual(len(config.all_effects()), 9 + 25)
        self.assertEqual(len(config.effects_for_polygon_steps(0)), 9)
        self.assertEqual(len(config.effects_for_polygon_steps(3)), 12)
        self.assertEqual(len(config.effects_for_polygon_steps(25)), 34)
        self.assertEqual(len({effect.id for effect in config.all_effects()}), 34)
        self.assertEqual([effect.title_ru for _, effect in models.POLYGON_EFFECTS[:3]],
                         ['Сопля-сосулька', 'Замлевшие уши', 'Снеговик'])
        self.assertEqual([effect.title_ru for _, effect in models.POLYGON_EFFECTS[18:20]],
                         ['Замёрзшие пальцы', 'Синие губы'])
        weights = [sum(effect.weight for _, effect in models.POLYGON_EFFECTS[start:end])
                   for start, end in ((0, 3), (3, 7), (7, 12), (12, 18), (18, 25))]
        self.assertEqual(weights, [14.0, 17.0, 18.0, 17.0, 19.0])
        self.assertEqual(config.polygon_effect_at_step(1).id, 'snot_icicle')
        self.assertEqual(config.polygon_effect_at_step(25).id, 'ice_cream_king')

    def test_polygon_effect_lookup_works_for_any_steps(self):
        config = models.DEFAULT_CONFIG
        self.assertEqual(config.effect_by_id('ice_cream_king').title_ru, 'Айс-крем король')
        caster, target = make_pair()
        caster.upgrades = {'polygon': {'level': 25, 'energy_spent': 576}}
        rng = random.Random(7)
        counts = {}
        for _ in range(5000):
            effect_id = core.roll_effect_id(
                rng, config, polygon_steps=caster.polygon_steps())
            counts[effect_id] = counts.get(effect_id, 0) + 1
        self.assertEqual(len(counts), 34)
        self.assertGreater(counts['sneeze'], counts['ice_cream_king'])
        # Новый эффект Полигона даёт бонус +1 ⚡ как «новый» (по seen_effects).
        caster.seen_effects = []
        caster.seen_effects.extend(e.id for e in config.all_effects() if e.id != 'ice_cream_king')
        target.seen_effects = []
        resolution = core.resolve_throw(
            caster, target, models.Outcome.FREEZE, NOW, SeqRandom([0.999999]),
            config=config)
        self.assertEqual(resolution.target.effect_id, 'ice_cream_king')
        self.assertEqual(resolution.energy.total, 2)  # 1 за разморозку + 1 за новый эффект

    def test_buy_upgrade_sublevels_instant_cooldown_and_errors(self):
        profile = core.create_profile(1, NOW)
        profile.energy = 100
        first = core.buy_upgrade(profile, 'press', NOW)
        self.assertEqual((first.step, first.level, first.price), (1, 0, 3))
        self.assertEqual(profile.energy, 97)
        self.assertEqual(profile.upgrades['press'], {'level': 1, 'energy_spent': 3})
        self.assertIsNone(profile.build)
        second = core.buy_upgrade(profile, 'press', NOW)
        self.assertEqual((second.step, second.price), (2, 4))
        self.assertEqual(profile.upgrades['press']['energy_spent'], 7)
        third = core.buy_upgrade(profile, 'press', NOW)
        self.assertEqual((third.step, third.level, third.price), (3, 1, 5))
        self.assertIsNotNone(profile.build)
        self.assertEqual(profile.build['branch'], 'press')
        self.assertEqual(profile.build['step'], 3)
        self.assertEqual(profile.build['ends_at'], NOW + 2 * 3600)
        # Пока скачок строится — один заказ за раз: новый скачок и та же ветка ждут.
        with self.assertRaises(models.InvalidCommand) as ctx:
            core.buy_upgrade(profile, 'press', NOW)
        self.assertEqual(ctx.exception.code, 'build_in_progress')
        profile.energy = 100
        core.buy_upgrade(profile, 'range', NOW)
        core.buy_upgrade(profile, 'range', NOW)
        with self.assertRaises(models.InvalidCommand) as ctx:
            core.buy_upgrade(profile, 'range', NOW)
        self.assertEqual(ctx.exception.code, 'build_in_progress')
        # Пока стройка идёт, действует на один шаг меньше.
        self.assertEqual(models.active_branch_steps(profile, 'press', NOW), 2)
        self.assertEqual(models.branch_step_gain(
            'press', models.active_branch_steps(profile, 'press', NOW)), 60.0)
        self.assertEqual(models.effective_freeze_seconds(models.DEFAULT_CONFIG, profile, None), 90)
        # Через 2 часа стройка завершается лениво: заказ снят, эффект полный.
        core.warm_profile(profile, NOW + 7200)
        self.assertIsNone(profile.build)
        self.assertEqual(models.active_branch_steps(profile, 'press', NOW + 7200), 3)
        self.assertEqual(models.branch_step_gain('press', 3), 89.0)
        fourth = core.buy_upgrade(profile, 'press', NOW + 7200)
        self.assertEqual((fourth.step, fourth.price, fourth.level), (4, 6, 1))

    def test_buy_upgrade_errors_and_custom_config(self):
        profile = core.create_profile(1, NOW)
        profile.energy = 2
        with self.assertRaises(models.NotEnoughEnergy) as ctx:
            core.buy_upgrade(profile, 'warehouse', NOW)
        self.assertEqual(ctx.exception.code, 'not_enough_energy')
        self.assertEqual((ctx.exception.energy, ctx.exception.price), (2, 3))
        self.assertEqual(profile.energy, 2)
        with self.assertRaises(models.InvalidCommand) as ctx:
            core.buy_upgrade(profile, 'guardhouse', NOW)
        self.assertEqual(ctx.exception.code, 'bad_branch')
        profile.upgrades['warehouse'] = {'level': 25, 'energy_spent': 576}
        with self.assertRaises(models.InvalidCommand) as ctx:
            core.buy_upgrade(profile, 'warehouse', NOW)
        self.assertEqual(ctx.exception.code, 'branch_complete')
        # Кастомный Config: своя таблица приростов и «без Энергии» для тестов.
        config = models.Config(upgrade_gains={'warehouse': (1,) * 25},
                               upgrade_unlimited_energy=True)
        fresh = core.create_profile(2, NOW, config)
        fresh.energy = 0
        purchase = core.buy_upgrade(fresh, 'warehouse', NOW, config)
        self.assertEqual((purchase.step, purchase.price), (1, 3))
        self.assertEqual(models.effective_capacity(config, fresh), 6)

    def test_buy_upgrade_rejects_off_season(self):
        profile = core.create_profile(1, NOW)
        profile.energy = 10
        with self.assertRaises(models.SeasonClosed):
            core.buy_upgrade(profile, 'press', ts(2026, 6, 1))

    def test_profile_build_field_roundtrip(self):
        profile = core.create_profile(1, NOW)
        profile.build = {'branch': 'press', 'step': 3, 'started_at': NOW,
                         'ends_at': NOW + 7200}
        profile.upgrades = {'press': {'level': 3, 'energy_spent': 12}}
        restored = models.Profile.from_document(profile.to_document())
        self.assertEqual(restored.build, profile.build)
        self.assertEqual(restored.upgrades, {'press': {'level': 3, 'energy_spent': 12}})
        self.assertEqual(restored.pending_build(NOW)['step'], 3)
        self.assertIsNone(restored.pending_build(NOW + 7200))
        clone = profile.copy()
        clone.build['step'] = 9
        self.assertEqual(profile.build['step'], 3)


if __name__ == '__main__':
    unittest.main()
