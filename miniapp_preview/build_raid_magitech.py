"""Build RAID: Магия стали standalone HTML page from modular ES sources."""
import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SCENES = {element: f'assets/raid_magitech_{element}.webp'
          for element in ('fire', 'air', 'earth', 'water')}
GARAGE_BACKGROUND = 'assets/mech_garage_bg.webp'
GARAGE_TREE_BACKGROUND = 'assets/mech_garage_tree_bg.webp'
LAUNCH_TEXTURE = 'assets/raid_launch_texture.webp'
ROUND_BUTTON_TEXTURE = 'assets/raid_round_button_texture.webp'
CONTINUE_TEXTURE = 'assets/raid_continue_texture.webp'
VALENTINE_LETTER_ICON = 'assets/valentine_letter_icon.webp'
SPRING_MUSIC_ART = 'assets/spring_music_achoo.webp'
INTRO_MUSIC = 'intro_music.mp3'
WINTER_MUSIC = 'assets/Christmas_theme.mp3'
NEWYEAR_MUSIC = 'assets/NovyGod_bells.mp3'
SWORD_TAKEN = 'assets/swordtaken.mp3'
SWORD_BLADE = 'assets/swordblade.mp3'
COIN_TAKEN = 'assets/cointaken.mp3'
COIN_DROP = 'assets/coinsdrop.mp3'
BOTTLE_CLINK = 'assets/clinkbottle.mp3'
BOTTLE_OPEN = 'assets/openbottle.mp3'
SHIELD_FIRST = 'assets/firstshield.mp3'
SHIELD_COLLECT = 'assets/sborshield.mp3'
CHECK_SFX = 'assets/check.mp3'
SHOP_OPEN_SFX = 'assets/shopopen.mp3'
LEVEL_UP_SFX = 'assets/levelup.mp3'
UPGRADE_SFX = 'assets/upgrade.mp3'
PHYLACTERY_ART = 'assets/lich_phylactery.webp'
TROPHY_ART = 'assets/raid_trophy.webp'
FORTUNE_COOKIE_ART = 'assets/fortune_cookie.svg'
FESTIVE_HAT_ART = 'assets/festive/pilot_santa_hat.webp'
FESTIVE_GARLAND_ART = 'assets/festive/mech_garland.webp'
# Advent cosmetic frames: nine-slice art (border-image) instead of flat CSS borders.
COSMETIC_FRAME_ART = {frame: f'assets/frames/{frame}.webp' for frame in (
    'frame_frost', 'frame_bronze_pine', 'frame_polar_crystal', 'frame_solstice_crown',
    'frame_polaris', 'frame_ice_facet', 'frame_aurora_veil',
    'frame_first_thaw', 'frame_spring_wake', 'frame_may_bloom',
    'frame_sunlit_route', 'frame_sunwheel', 'frame_thunder_horizon',
    'frame_amber_leaves', 'frame_lantern_mist', 'frame_first_frost')}
# Weekly Top-3 awards use separate arched art for each rank. Keep the old
# beer_* reward IDs in storage/API; these names only identify the new artwork.
CHALLENGE_FRAME_ART = {f'frame_challenge_{rank}': f'assets/frames/frame_challenge_{rank}.webp'
                       for rank in ('gold', 'silver', 'bronze')}
MONSTER_ART_DIR = 'assets/monsters'
_MONSTER_META = json.loads((HERE / 'raid_monsters.json').read_text(encoding='utf-8'))
MONSTER_PORTRAIT_IDS = tuple(_MONSTER_META['sources'].keys())
MONSTER_ASSETS = tuple(f'{MONSTER_ART_DIR}/{key}.webp' for key in MONSTER_PORTRAIT_IDS)
PILOT_SLUGS = ('mercenary', 'biochemist', 'breacher', 'quartermaster', 'survivalist',
               'assault', 'armorer', 'interceptor', 'thermite', 'tactician')
PILOT_ASSETS = tuple(f'assets/pilots/{slug}_{kind}.webp'
                     for slug in PILOT_SLUGS for kind in ('portrait', 'seated'))
FESTIVE_PILOT_ASSETS = {slug: f'assets/pilots/{slug}_festive.webp' for slug in PILOT_SLUGS}
MECH_SLUGS = ('adventurer', 'barbarian', 'mage', 'ranger', 'rogue',
              'priest', 'paladin', 'raider', 'warrior', 'assassin')
MECH_ASSETS = tuple(f'assets/mech_{mech}.webp' for mech in MECH_SLUGS)
MECH_HEAD_ASSETS = tuple(f'assets/mech_head_{mech}.webp' for mech in MECH_SLUGS)
POTION_ASSETS = tuple(f'assets/raid_potion_{kind}.webp'
                      for kind in ('health', 'mana', 'acid', 'explosive'))
SHIELD_ASSETS = tuple(f'assets/raid_shield_{index}.webp' for index in range(5))
WEAPON_ASSETS = tuple(f'assets/raid_weapon_{index}.webp' for index in range(6))
ARROW_ASSET = 'assets/raid_weapon_arrow_0.webp'
EQUIPMENT_ASSETS = tuple(f'assets/equipment/{slot}_{index}.webp'
                         for slot in ('helmet', 'armour', 'accessory') for index in range(5))
ORB_FOG_MASK = 'assets/orb_fog_mask.webp'
ORNAMENT_IDS = (
    'fire_orb', 'fire_lantern', 'fire_ember', 'fire_anvil', 'fire_heart',
    'air_crystal', 'air_icicle', 'air_chime', 'air_spark', 'air_feather',
    'earth_cone', 'earth_lantern', 'earth_acorn', 'earth_leaf', 'earth_owl',
    'water_pearl', 'water_star', 'water_coral', 'water_shell', 'water_angler',
)
ORNAMENT_ASSETS = tuple(f'assets/ornaments/{oid}.webp' for oid in ORNAMENT_IDS)
# APK versionCode that this page expects. Kept at 1 on purpose: an installed
# 1.2.2 (code 122) has an EMPTY ApkSelfUpdater for the store flavor, so it can
# never install an APK itself — but it CAN show the update banner and send the
# player to the release page, where the browser downloads and installs the file.
# Gating it out here would strand those players with no Web-OTA and no banner.
# Once everyone is on a flavor with real in-place install, this can go to the
# current release code (fail-closed for older builds).
MIN_APK_VERSION_CODE = 1

JS_SOURCES = (
    'src/main.js',
    'src/i18n.js',
    'src/locale_en.js',
    'src/profile_visuals.js',
    'src/dev_clock.js',
    'src/dev_tools.js',
    'src/app_update.js',
    'src/config_data.js',
    'src/pilot_callsigns.js',
    'src/state_storage.js',
    'src/cloud_api.js',
    'src/board_combat.js',
    'src/skills_flow.js',
    'src/media_haptics.js',
    'src/turn_resolution.js',
    'src/modals_garage.js',
    'src/init_onboarding.js',
    'src/story_lore.js',
    'src/advent_cosmetics.js',
    'src/advent_seasons.js',
    'src/advent_cycle.js',
    'src/advent_packs.js',
    'src/perf_settings.js',
    'src/seasonal_event.js',
    'src/tree_retire.js',
    'src/valentine_event.js',
    'src/spring_event.js',
    # Bundled through imports, so esbuild pulls it into the page: every module
    # that reaches the bundle must also reach the fingerprint, or a change to
    # this file alone keeps the old build_id and the Android Web-OTA updater
    # skips the update (remote build equals the current one).
    'src/valentine_pack.mjs',
    'src/spring_pack.mjs',
)
SOURCES = ('build_raid_magitech.py', 'raid_magitech.html', 'raid_magitech.css',
           *JS_SOURCES, 'holiday_foundation/valentine.mjs', 'holiday_foundation/spring.mjs',
           'content/advent/cosmetic_catalog.json', 'content/advent/reward_fixes.json',
           'content/advent/star_schedule_fixes.json', 'content/advent/claimed_reward_recovery.json',
           'content/advent/manifest-v3.json',
           *(f'content/advent/2027-{month:02d}{"-v2" if month <= 2 else ""}.json' for month in range(1, 12)),
           'raid_monsters.json', GARAGE_BACKGROUND, GARAGE_TREE_BACKGROUND, LAUNCH_TEXTURE,
           ROUND_BUTTON_TEXTURE, CONTINUE_TEXTURE, INTRO_MUSIC, WINTER_MUSIC, NEWYEAR_MUSIC, SWORD_TAKEN, SWORD_BLADE,
           COIN_TAKEN, COIN_DROP, BOTTLE_CLINK, BOTTLE_OPEN, SHIELD_FIRST, SHIELD_COLLECT,
           CHECK_SFX, SHOP_OPEN_SFX, LEVEL_UP_SFX, UPGRADE_SFX,
           PHYLACTERY_ART, TROPHY_ART, FORTUNE_COOKIE_ART, FESTIVE_HAT_ART, FESTIVE_GARLAND_ART, VALENTINE_LETTER_ICON, SPRING_MUSIC_ART,
           *COSMETIC_FRAME_ART.values(), *CHALLENGE_FRAME_ART.values(),
           'assets/raid_emblem.webp', 'assets/back_button_ornament.webp',
           'assets/pilot_arrow_button.webp', 'assets/pilot_accept_button.webp',
           *MONSTER_ASSETS, *PILOT_ASSETS, *FESTIVE_PILOT_ASSETS.values(), *MECH_ASSETS, *MECH_HEAD_ASSETS,
           *POTION_ASSETS, *SHIELD_ASSETS, *WEAPON_ASSETS, ARROW_ASSET, *EQUIPMENT_ASSETS, ORB_FOG_MASK,
           *ORNAMENT_ASSETS, *SCENES.values())


def _esbuild_bin() -> str:
    local_bin = HERE / 'node_modules' / '.bin' / 'esbuild'
    exe = str(local_bin) if local_bin.exists() else (shutil.which('esbuild') or '')
    if not exe:
        raise RuntimeError(
            'esbuild not found. Run `npm install --prefix miniapp_preview` first.'
        )
    return exe


def bundle_js() -> str:
    """Bundle ES modules under miniapp_preview/src/ into a single IIFE via esbuild.

    Uses --minify-whitespace and --minify-syntax (preserving function/identifier
    names so runtime hooks and tests remain intact while stripping comments and
    redundant whitespace).
    """
    proc = subprocess.run(
        [
            _esbuild_bin(),
            str(HERE / 'src' / 'main.js'),
            '--bundle',
            '--format=iife',
            '--target=es2020',
            '--charset=utf8',
            '--minify-whitespace',
            '--minify-syntax',
        ],
        cwd=str(ROOT),
        check=True,
        capture_output=True,
        text=True,
        encoding='utf-8',
    )
    return proc.stdout


def minify_css(css: str) -> str:
    """Minify resolved CSS via esbuild without altering selectors or custom props."""
    proc = subprocess.run(
        [
            _esbuild_bin(),
            '--loader=css',
            '--charset=utf8',
            '--minify',
        ],
        input=css,
        cwd=str(ROOT),
        check=True,
        capture_output=True,
        text=True,
        encoding='utf-8',
    )
    return proc.stdout


def _asset_url(rel: str, build_id: str) -> str:
    return f'miniapp_preview/{rel}?v={build_id}'


def _resolve_monster_portraits(portrait_ids: tuple[str, ...], build_id: str) -> tuple[dict, dict]:
    urls = {}
    digests = {}
    for key in portrait_ids:
        rel = f'{MONSTER_ART_DIR}/{key}.webp'
        dest = HERE / rel
        if not dest.is_file():
            raise FileNotFoundError(f'Missing monster portrait file: {rel}')
        raw = dest.read_bytes()
        if raw[:4] != b'RIFF' or raw[8:12] != b'WEBP':
            raise ValueError(f'Unexpected monster portrait format for {rel}')
        urls[key] = _asset_url(rel, build_id)
        digests[key] = hashlib.sha256(raw).hexdigest()
    return urls, digests


def _bundled_module_refs(entry: str) -> list[str]:
    """Return every relative module the esbuild entry actually pulls in.

    The fingerprint is only as good as `JS_SOURCES`: a module bundled through an
    import but missing from that tuple changes the page without changing
    `build_id`, and the Android Web-OTA updater treats the download as already
    installed. Resolving the import graph here keeps that list honest.
    """
    pattern = re.compile(r"""(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]""")
    pending, seen = [HERE / entry], set()
    while pending:
        module = pending.pop()
        if module in seen or not module.is_file():
            continue
        seen.add(module)
        for spec in pattern.findall(module.read_text(encoding='utf-8')):
            if spec.startswith('.'):
                pending.append((module.parent / spec).resolve())
    return sorted(path.relative_to(HERE).as_posix() for path in seen)


def _check_fingerprint_covers_bundle() -> None:
    unhashed = [name for name in _bundled_module_refs('src/main.js') if name not in SOURCES]
    if unhashed:
        raise ValueError(
            'Modules reach the bundle but not the build fingerprint: '
            + ', '.join(unhashed)
            + ' — add them to JS_SOURCES, otherwise build_id does not change'
        )


def compact_svg(markup: str) -> str:
    """Tighten inline SVG markup (hand-written icon/illustration files).

    Only whitespace between tags and repeated spaces *inside a tag* are touched,
    so path data, text nodes and attributes keep their meaning. SVG is the one
    place where the template spends real bytes on formatting.
    """
    def tight(match: re.Match) -> str:
        block = re.sub(r'>\s+<', '><', match.group(0))
        return re.sub(r'\s{2,}', ' ', block).replace(' />', '/>')

    return re.sub(r'<svg\b.*?</svg>', tight, markup, flags=re.S)


def collapse_markup_whitespace(markup: str) -> str:
    """Drop indentation-only whitespace *between* tags.

    The page ships inside a 2 MiB budget and the hand-written template is
    indented for humans. Every run here has a block-level element on at least
    one side, so it renders identically; text nodes keep their single spaces,
    and <pre>/<textarea>/comments are never touched.
    """
    protected: list[str] = []

    def keep(match: re.Match) -> str:
        protected.append(match.group(0))
        return f'\u0000{len(protected) - 1}\u0000'

    markup = re.sub(r'<!--.*?-->|<(pre|textarea|script|style)\b[^>]*>.*?</\1>', keep, markup, flags=re.S)
    markup = re.sub(r'>[ \t]*\n[ \t]*(?=<)', '>', markup)
    markup = re.sub(r'\n[ \t]+', '\n', markup)
    return re.sub(r'\u0000(\d+)\u0000', lambda m: protected[int(m.group(1))], markup)

def main():
    _check_fingerprint_covers_bundle()
    fingerprint = hashlib.sha256()
    for name in SOURCES:
        fingerprint.update(name.encode('utf-8') + b'\0' + (HERE / name).read_bytes() + b'\0')
    build_id = fingerprint.hexdigest()[:12]
    html = (HERE / 'raid_magitech.html').read_text(encoding='utf-8')
    css = (HERE / 'raid_magitech.css').read_text(encoding='utf-8')
    js = bundle_js()
    art = json.loads((HERE / 'raid_monsters.json').read_text(encoding='utf-8'))
    catalog = art['special_catalog']
    expected, ready = list(range(2, 33)), catalog['ready_types']
    if (catalog['expected_types'] != expected or ready != sorted(set(ready))
            or any(type(enemy) is not int or enemy not in expected for enemy in ready)
            or type(catalog['complete']) is not bool or catalog['complete'] != (ready == expected)):
        raise ValueError('Invalid special portrait coverage; never label an unfinished set complete')
    portrait_ids = tuple(art['sources'].keys())
    monster_urls, portrait_digests = _resolve_monster_portraits(portrait_ids, build_id)
    for element in SCENES:
        keys = [f'{element}_special_{enemy:02d}' for enemy in ready]
        if any(key not in portrait_digests for key in keys) or len({portrait_digests[key] for key in keys}) != len(keys):
            raise ValueError(f'Missing or duplicate special portraits for {element}')
    if not catalog['complete']:
        print(f'WORK IN PROGRESS: unique special portraits {len(ready)}/31 per element; not a complete catalogue')
    for element, name in SCENES.items():
        css = css.replace(f'__RAID_SCENE_{element.upper()}__', _asset_url(name, build_id))
    css = css.replace('__RAID_GARAGE_BACKGROUND__', _asset_url(GARAGE_BACKGROUND, build_id))
    css = css.replace('__RAID_GARAGE_TREE_BACKGROUND__', _asset_url(GARAGE_TREE_BACKGROUND, build_id))
    css = css.replace('__RAID_LAUNCH_TEXTURE__', _asset_url(LAUNCH_TEXTURE, build_id))
    css = css.replace('__RAID_ROUND_BUTTON_TEXTURE__', _asset_url(ROUND_BUTTON_TEXTURE, build_id))
    css = css.replace('__RAID_CONTINUE_TEXTURE__', _asset_url(CONTINUE_TEXTURE, build_id))
    css = css.replace('__RAID_ORB_FOG_MASK__', _asset_url(ORB_FOG_MASK, build_id))
    for token, rel in {**COSMETIC_FRAME_ART, **CHALLENGE_FRAME_ART}.items():
        css = css.replace(f'__RAID_FRAME_{token.upper()}__', _asset_url(rel, build_id))
    if '__RAID_FRAME_' in css:
        raise ValueError('Failed to inject cosmetic frame artwork into CSS')
    css = minify_css(css)
    html = html.replace('__RAID_INTRO_MUSIC__', _asset_url(INTRO_MUSIC, build_id))
    html = html.replace('__RAID_WINTER_MUSIC__', _asset_url(WINTER_MUSIC, build_id))
    html = html.replace('__RAID_NEWYEAR_MUSIC__', _asset_url(NEWYEAR_MUSIC, build_id))
    html = html.replace('__VALENTINE_LETTER_ICON__', _asset_url(VALENTINE_LETTER_ICON, build_id))
    if '__VALENTINE_LETTER_ICON__' in html:
        raise ValueError('Failed to inject the valentine letter icon')
    html = html.replace('__RAID_SWORDTAKEN__', _asset_url(SWORD_TAKEN, build_id))
    html = html.replace('__RAID_SWORDBLADE__', _asset_url(SWORD_BLADE, build_id))
    html = html.replace('__RAID_COINTAKEN__', _asset_url(COIN_TAKEN, build_id))
    html = html.replace('__RAID_COINDROP__', _asset_url(COIN_DROP, build_id))
    html = html.replace('__RAID_CLINKBOTTLE__', _asset_url(BOTTLE_CLINK, build_id))
    html = html.replace('__RAID_OPENBOTTLE__', _asset_url(BOTTLE_OPEN, build_id))
    html = html.replace('__RAID_FIRSTSHIELD__', _asset_url(SHIELD_FIRST, build_id))
    html = html.replace('__RAID_SBORSHIELD__', _asset_url(SHIELD_COLLECT, build_id))
    html = html.replace('__RAID_CHECK__', _asset_url(CHECK_SFX, build_id))
    html = html.replace('__RAID_SHOPOPEN__', _asset_url(SHOP_OPEN_SFX, build_id))
    html = html.replace('__RAID_LEVELUP__', _asset_url(LEVEL_UP_SFX, build_id))
    html = html.replace('__RAID_UPGRADE__', _asset_url(UPGRADE_SFX, build_id))
    # The round shield was replaced in-place; include the build fingerprint so
    # browser/WebView caches cannot keep showing its previous bronze artwork.
    for src_rel, asset_rel in (('assets/lich_phylactery.webp', PHYLACTERY_ART),
                               ('assets/raid_trophy.webp', TROPHY_ART),
                               ('assets/spring_music_achoo.webp', SPRING_MUSIC_ART),
                               ('miniapp_preview/assets/raid_shield_1.webp', SHIELD_ASSETS[1])):
        asset_url = _asset_url(asset_rel, build_id)
        replaced = js.replace(f"'{src_rel}'", f"'{asset_url}'").replace(f'"{src_rel}"', f'"{asset_url}"')
        if replaced == js:
            raise ValueError(f'Expected bundled JS to contain {src_rel!r}')
        js = replaced
    js = js.replace('__RAID_FORTUNE_COOKIE__', _asset_url(FORTUNE_COOKIE_ART, build_id))
    if '__RAID_FORTUNE_COOKIE__' in js:
        raise ValueError('Failed to inject the fortune-cookie art')
    for token, asset in (('__RAID_FESTIVE_HAT__', FESTIVE_HAT_ART),
                         ('__RAID_FESTIVE_GARLAND__', FESTIVE_GARLAND_ART)):
        js = js.replace(token, _asset_url(asset, build_id))
        if token in js:
            raise ValueError(f'Failed to inject festive asset {token} into JS bundle')
    ornament_urls = {oid: _asset_url(f'assets/ornaments/{oid}.webp', build_id) for oid in ORNAMENT_IDS}
    festive_pilot_urls = {slug: _asset_url(rel, build_id) for slug, rel in FESTIVE_PILOT_ASSETS.items()}
    art_js = ('window.RAID_MONSTER_CATALOG = ' + json.dumps(catalog, separators=(',', ':')) + ';\n'
              + 'window.RAID_MONSTER_ART = ' + json.dumps(monster_urls, separators=(',', ':')) + ';\n'
              + 'window.RAID_ORNAMENT_ART = ' + json.dumps(ornament_urls, separators=(',', ':')) + ';\n'
              + 'window.RAID_FESTIVE_PILOT_ART = ' + json.dumps(festive_pilot_urls, separators=(',', ':')) + ';\n'
              + 'window.RAID_GARAGE_TREE_ART = ' + json.dumps(_asset_url(GARAGE_TREE_BACKGROUND, build_id)) + ';\n')
    # Explicit visual-test switch: preview with every mech at least level 5 to inspect
    # the pilot carousel. It is inert unless ?pilot-demo=1 is requested.
    pilot_demo = """(function(){
      if (new URLSearchParams(location.search).get('pilot-demo') !== '1') return;
      try {
        var ids = ['adventurer','barbarian','mage','ranger','rogue','priest','paladin','raider','warrior','assassin'];
        var telegram = new URLSearchParams(location.search).get('telegram') === '1';
        var uid = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initDataUnsafe && window.Telegram.WebApp.initDataUnsafe.user && window.Telegram.WebApp.initDataUnsafe.user.id;
        var prefix = telegram && Number.isSafeInteger(uid) ? 'raid:magitech:tg:' + uid + ':' : 'raid:magitech:';
        var key = prefix + 'classLevels';
        var old = JSON.parse(localStorage.getItem(key) || '{}');
        ids.forEach(function(id){ old[id] = Math.max(5, Number(old[id]) || 0); });
        localStorage.setItem(key, JSON.stringify(old));
      } catch (error) { console.warn('Pilot demo levels could not be prepared', error); }
    })();\n"""
    html = collapse_markup_whitespace(compact_svg(html))
    html = html.replace('__RAID_BUILD__', build_id)
    html = html.replace('/*__STYLE__*/', css).replace('/*__SCRIPT__*/', art_js + pilot_demo + js.replace('</', '<\\/'))
    target = ROOT / 'lunapark-raid-magitech.html'
    target.write_text(html, encoding='utf-8')
    manifest = _write_ota_manifest(target, build_id)
    print(
        f'Built {target} ({target.stat().st_size} bytes, build {build_id}, '
        f'manifest {len(manifest["files"])} assets)'
    )


def _file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _write_ota_manifest(entry_path: Path, build_id: str) -> dict:
    """Emit raid-manifest.json for Android Web-OTA incremental SHA-256 updates."""
    runtime_assets: set[str] = set()
    for name in SOURCES:
        if name.startswith('assets/') or name == INTRO_MUSIC:
            runtime_assets.add(f'miniapp_preview/{name}')
    monsters_dir = HERE / MONSTER_ART_DIR
    if monsters_dir.is_dir():
        for p in monsters_dir.glob('*.webp'):
            runtime_assets.add(f'miniapp_preview/{MONSTER_ART_DIR}/{p.name}')

    files = []
    for rel in sorted(runtime_assets):
        full = ROOT / rel
        if not full.is_file():
            continue
        files.append({
            'path': rel,
            'sha256': _file_sha256(full),
            'size': full.stat().st_size,
        })

    manifest = {
        'schema': 1,
        'build_id': build_id,
        # The page now installs the APK in place (both flavors), and older
        # builds would show a button that only opened a browser. Bumping the
        # gate makes 1.2.2 and below keep their own last Web-OTA build instead
        # of picking up a page whose button misbehaves — the honest trade is
        # "old page, working" over "new page, broken button".
        'min_apk_version_code': MIN_APK_VERSION_CODE,
        'entry': {
            'path': entry_path.name,
            'sha256': _file_sha256(entry_path),
            'size': entry_path.stat().st_size,
        },
        'files': files,
    }
    manifest_path = ROOT / 'raid-manifest.json'
    manifest_path.write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    return manifest


if __name__ == '__main__':
    main()
