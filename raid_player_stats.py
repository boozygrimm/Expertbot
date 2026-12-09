"""Read-only owner statistics for real RAID profiles and saved results.

The sources are not a presence log: ordinary/daily results use device-provided
completion times, while saved Beer Challenge victories use server insertion
time. A player's ID can occur in several collections, so activity is deduped
across all of them before calculating rolling windows.
"""
from __future__ import annotations

from dataclasses import dataclass
import time
from typing import Any

from raid_leaderboard_rivals import DAY_MS, RIVAL_ID_BASE


@dataclass(frozen=True)
class PlayerCounts:
    telegram: int = 0
    guests: int = 0

    @property
    def total(self) -> int:
        return self.telegram + self.guests


@dataclass(frozen=True)
class RaidPlayerStats:
    measured_at_ms: int
    profiles: PlayerCounts
    active_24h: PlayerCounts
    active_7d: PlayerCounts
    active_30d: PlayerCounts


def _real_id_query(field: str, kind: str | None = None) -> dict[str, Any]:
    """Filter by identity, never by callsign; guests also have negative IDs.

    Synthetic profiles created for daily rewards do not necessarily have a
    synthetic marker, so both the reserved rival range and the marker matter.
    Only integer IDs are produced by the authentication paths.
    """
    if kind == 'telegram':
        bounds = {'$gt': 0}
    elif kind == 'guest':
        bounds = {'$gt': RIVAL_ID_BASE, '$lt': 0}
    else:
        bounds = {'$gt': RIVAL_ID_BASE, '$ne': 0}
    return {
        field: bounds,
        '$or': [{field: {'$type': 'int'}}, {field: {'$type': 'long'}}],
        'synthetic': {'$ne': True},
    }


async def _merge_latest_results(
    collection: Any,
    id_field: str,
    time_field: str,
    now_ms: int,
    latest: dict[int, int | float],
) -> None:
    """Stream one latest timestamp per real ID from a bounded Mongo query."""
    query = _real_id_query(id_field)
    # Mongo field predicates can also match elements inside arrays. Exclude
    # malformed array fields before grouping, so they cannot hide a valid row.
    query[id_field]['$not'] = {'$type': 'array'}
    query[time_field] = {
        '$gte': now_ms - 30 * DAY_MS, '$lte': now_ms, '$not': {'$type': 'array'},
    }
    pipeline = [
        {'$match': query},
        {'$group': {'_id': f'${id_field}', 'latest': {'$max': f'${time_field}'}}},
    ]
    async for row in collection.aggregate(pipeline, allowDiskUse=True):
        player_id = row['_id']
        timestamp = row['latest']
        if (isinstance(player_id, bool) or not isinstance(player_id, int)
                or isinstance(timestamp, bool) or not isinstance(timestamp, (int, float))):
            continue
        if player_id not in latest or timestamp > latest[player_id]:
            latest[player_id] = timestamp


async def get_raid_player_stats(mongo: Any, *, now_ms: int | None = None) -> RaidPlayerStats:
    """Count existing cloud profiles and IDs with saved results in 24h/7d/30d.

    Profile counts use the authoritative profile _id, not expiring sessions.
    Activity can include an ID without a cloud profile. The three rolling
    windows are inclusive at both ends and share the same measurement time.
    No collections are changed; database errors are allowed to propagate.
    """
    now = int(time.time() * 1000) if now_ms is None else int(now_ms)
    profiles = mongo['raid_profiles']
    # Reset/link sentinels hold no player profile; they only reject stale writes.
    hidden = {'_raid_reset': {'$ne': True}, '_raid_closed': {'$ne': True}}
    telegram = await profiles.count_documents({**_real_id_query('_id', 'telegram'), **hidden})
    guests = await profiles.count_documents({**_real_id_query('_id', 'guest'), **hidden})

    latest: dict[int, int | float] = {}
    # Beer challenges have no client finished_at; only the first successful
    # challenge against each target is stored, at the server's created_at.
    for collection, id_field, time_field in (
        ('raid_runs', 'tg_id', 'finished_at'),
        ('raid_daily_runs', 'tg_id', 'finished_at'),
        ('raid_daily_runs_v2', 'tg_id', 'finished_at'),
        ('raid_daily_runs_v3', 'tg_id', 'finished_at'),
        ('raid_challenges', 'challenger_tg_id', 'created_at'),
    ):
        await _merge_latest_results(mongo[collection], id_field, time_field, now, latest)

    def active(days: int) -> PlayerCounts:
        cutoff = now - days * DAY_MS
        telegram_count = sum(1 for uid, ts in latest.items() if uid > 0 and ts >= cutoff)
        guest_count = sum(1 for uid, ts in latest.items() if uid < 0 and ts >= cutoff)
        return PlayerCounts(telegram_count, guest_count)

    return RaidPlayerStats(
        measured_at_ms=now,
        profiles=PlayerCounts(telegram, guests),
        active_24h=active(1),
        active_7d=active(7),
        active_30d=active(30),
    )
