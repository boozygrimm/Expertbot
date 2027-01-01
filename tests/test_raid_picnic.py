import os
from copy import deepcopy

os.environ.setdefault("MONGO_URI", "mongodb://localhost:27017")
os.environ.setdefault("TELEGRAM_TOKEN", "123456:TESTTOKEN_RAID")

from raid_api import _PICNIC_ITEMS, _public_profile_view, merge_raid_profile


def sync(old, years=None):
    payload = {} if years is None else {'picnic': {'version': 1, 'years': years}}
    return merge_raid_profile(old, payload, {'tg_id': 12345, 'display_name': 'Pilot', 'username': 'pilot'})


def test_picnic_profile_merge_and_old_client():
    smoke, sun = 'trail_picnic_smoke', 'trail_picnic_sun'
    bucket = {'stage': 'active', 'items': sorted(_PICNIC_ITEMS), 'secondary': ['recipe_2'],
              'stats': {'maxChain': 12}, 'trailSouvenirs': [smoke], 'selectedTrailId': smoke, 'chosenAt': 120}
    a = sync(None, {'2027': bucket})
    b = sync(a, {'2027': {**bucket, 'stats': {'tilesCleared': 170}, 'secondary': ['tale_mage'],
                          'trailSouvenirs': [sun], 'selectedTrailId': sun, 'chosenAt': 150},
                 '2028': {'stage': 'artifact_found'}})
    years = _public_profile_view(sync(b))['picnic']['years']
    assert years['2027']['selectedTrailId'] == smoke
    assert years['2027']['secondary'] == ['recipe_2', 'tale_mage']
    assert years['2027']['stats']['maxChain'] == 12
    assert years['2027']['stats']['tilesCleared'] == 170
    assert years['2028']['stage'] == 'artifact_found'
    assert sync(b, years)['picnic'] == b['picnic']


def test_picnic_profile_bad_payload_never_replaces_valid_data():
    valid = {'stage': 'active', 'items': ['pic_fire_coal_bucket']}
    original = sync(None, {'2027': valid})
    for bad in [{'secondary': ['recipe_2']}, {'items': ['bogus']}, {'items': [{}]}, {'completedAt': True},
                {'stats': {'maxChain': -4}}, {'selectedTrailId': 'trail_picnic_sun'}, {'stage': 'broken'}]:
        assert sync(deepcopy(original), {'2027': {**valid, **bad}})['picnic'] == original['picnic']


def test_picnic_earliest_offline_choice_and_tie_break_are_order_independent():
    def choice(trail, when):
        return {'2027': {'stage': 'active', 'items': sorted(_PICNIC_ITEMS),
                         'trailSouvenirs': [trail], 'selectedTrailId': trail, 'chosenAt': when}}

    for first, second, expected in [(1, 2, 'trail_picnic_smoke'), (2, 1, 'trail_picnic_hangar'),
                                    (1, 1, 'trail_picnic_hangar')]:
        a = choice('trail_picnic_smoke', first)
        b = choice('trail_picnic_hangar', second)
        for x, y in ((a, b), (b, a)):
            result = sync(sync(None, x), y)['picnic']['years']['2027']
            assert (result['chosenAt'], result['selectedTrailId']) == (min(first, second), expected)


def test_picnic_first_dates_survive_both_sync_orders_and_prelaunch_year_is_ignored():
    import calendar
    start = calendar.timegm((2027, 6, 10, 0, 0, 0)) * 1000
    a = dict(stage='active', startedAt=start, completedAt=start+5000)
    b = dict(stage='active', startedAt=start+1000, completedAt=start+3000)
    for first, second in ((a, b), (b, a)):
        old = sync(None, {'2027': first})
        years = sync(old, {'2027': second, '2026': {'stage': 'active'}})['picnic']['years']
        assert set(years) == {'2027'}
        assert years['2027']['startedAt'] == start
        assert years['2027']['completedAt'] == start+3000
