#!/usr/bin/env python3
"""Serve a sandbox-only, interactive preview of the actual built RAID game.

The game runs with a simulated February 2027 and a simulated local collection.
Nothing is written to a real account, and this helper is not part of the app or
Android OTA. Run: python3 design/seasonal_holidays/preview_game_server.py
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
import json
import mimetypes
import os

ROOT = Path(__file__).resolve().parents[2]
PACK = ROOT / 'miniapp_preview/content/holidays/valentine/v1'
CATALOG = json.loads((PACK / 'catalog.json').read_text(encoding='utf-8'))
ALL_GIFTS = [g['id'] for region in CATALOG['regions'] for g in region['gifts']]
CARDS = json.loads((PACK / 'cards.json').read_text(encoding='utf-8'))['cards']
BOX = 'val_water_shell_box'
ORDERED = [BOX] + [gift for gift in ALL_GIFTS if gift != BOX]

# The published build restricts its development flag to known sandbox hosts.
# Arena may embed this separate preview under a different proxy hostname, so
# change that gate only in the HTML served by this preview server. The checked-
# in build and its production release gate remain untouched.
BUILT_PREVIEW_GATE = ('function isValentineDevelopmentPreview(){try{let host=String(window.location?.hostname||"").toLowerCase();'
                      'return window.__RAID_VALENTINE_PREVIEW__===!0&&(host==="localhost"||host==="127.0.0.1"||host.endsWith(".e2b.app"))}'
                      'catch{return!1}}')
SERVER_PREVIEW_GATE = 'function isValentineDevelopmentPreview(){return window.__RAID_VALENTINE_PREVIEW__===true}'

PAGE = '''<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Февральское событие RAID — рабочая проба</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#091715;color:#e6f4e8;font:14px/1.4 system-ui,sans-serif}
main{max-width:700px;margin:auto;padding:12px}h1{font:600 20px/1.2 Georgia,serif;color:#ffe8c0;margin:0 0 7px}
p{margin:5px 0;color:#c7d8c8}.note{font-size:12px;color:#adbeaf}.controls{display:flex;gap:6px;flex-wrap:wrap;margin:10px 0}
button{padding:8px 12px;color:#e8f7e9;background:#173c33;border:1px solid #618879;border-radius:9px;font:600 12px system-ui;cursor:pointer}
button[aria-pressed=true]{background:#624326;border-color:#ebc481;color:#fff4d9}button:focus-visible{outline:2px solid #fff1b8;outline-offset:2px}
iframe{display:block;width:min(100%,440px);height:min(820px,calc(100dvh - 165px));min-height:520px;margin:auto;border:1px solid #526b5d;border-radius:12px;background:#10211e}
</style></head><body><main>
<h1>Февральское событие · проба в игре</h1>
<p>Нажми на плашку в Гараже, чтобы открыть витрину. Во вкладке «Освещение» — пробные задания и общий вид софитов и прожекторов; шкатулка справа включает музыку.</p>
<p class="note">Дата — 8 февраля 2027, находки примерные. «Все письма» открывает всех пилотов только в этой пробе. «Зимний архив» создаёт отдельный пример: открой «Облик» → «Новогодний архив». Это не сохранение игрока и не выпуск события.</p>
<div class="controls" role="group" aria-label="Пример коллекции">
<button type="button" data-count="0" aria-pressed="false">Начало · 0/20</button>
<button type="button" data-count="1" aria-pressed="true">Шкатулка · 1/20</button>
<button type="button" data-count="8" aria-pressed="false">8/20</button>
<button type="button" data-count="20" aria-pressed="false">20/20</button>
<button type="button" data-count="20" data-cards="all" aria-pressed="false">Все 29 писем</button>
<button type="button" data-count="8" data-winter="1" aria-pressed="false">Зимний архив</button></div>
<iframe id="game" title="RAID: Гараж с февральской витриной" src="/game?gifts=1&amp;api=off&amp;adventBase=off"></iframe>
</main><script>
const frame=document.getElementById('game');
for(const button of document.querySelectorAll('[data-count]')) button.addEventListener('click',()=>{
  for(const other of document.querySelectorAll('[data-count]')) other.setAttribute('aria-pressed',String(other===button));
  if(button.dataset.winter){
    // Explicitly clicking this button resets only the sandbox winter fixture;
    // reloading the frame otherwise retains the selected souvenir.
    localStorage.setItem('raid:magitech:seasonal',JSON.stringify({events:{'2026_new_year':{
      stage:'active',firstArtifact:'fire_orb',items:['fire_orb','air_crystal','earth_owl','water_pearl'],
      claimedDays:[1,2,3],claimedMilestones:[3],surpriseShown:true,
      pilotHats:['adventurer','mage'],mechGarlands:['adventurer','warrior']
    }},fortunes:{unopened:0,openedIds:[],favorites:[]}}));
    let cosmetics={}; try{cosmetics=JSON.parse(localStorage.getItem('raid:magitech:cosmetics:v1')||'{}')||{};}catch(e){}
    cosmetics.unlocked=[...new Set([...(Array.isArray(cosmetics.unlocked)?cosmetics.unlocked:[]),'trail_frost_mist','trail_stardust','trail_ember_comet'])];
    localStorage.setItem('raid:magitech:cosmetics:v1',JSON.stringify(cosmetics));
    localStorage.removeItem('raid:magitech:tree-souvenir:v1');
  }
  frame.src='/game?gifts='+button.dataset.count+(button.dataset.cards?'&cards='+button.dataset.cards:'')+'&api=off&adventBase=off';
});
</script></body></html>'''

class Handler(BaseHTTPRequestHandler):
    def send(self, data, mime, status=200):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        request = urlsplit(self.path)
        if request.path == '/':
            return self.send(PAGE.encode(), 'text/html; charset=utf-8')
        if request.path == '/game':
            params = parse_qs(request.query)
            raw = params.get('gifts', ['1'])[0]
            count = int(raw) if raw.isdigit() and 0 <= int(raw) <= 20 else 1
            bucket = {'collected': ORDERED[:count]}
            all_cards = count == 20 and params.get('cards', [''])[0] == 'all'
            if all_cards:
                bucket['cards'] = [card['id'] for card in CARDS]
                bucket['shownCards'] = list(bucket['cards'])
            progress = json.dumps({'version': 1, 'years': {'2027': bucket}}, ensure_ascii=False)
            preserve = params.get('preserve', ['0'])[0] == '1'
            # Optional clock override is restricted to early 2027 and parsed
            # as an integer before it is embedded in the preview page.
            raw_clock = params.get('utcMs', [''])[0]
            clock = int(raw_clock) if len(raw_clock) == 13 and raw_clock.isdigit() else 0
            clock_js = str(clock) if 1798761600000 <= clock < 1806537600000 else 'NativeDate.UTC(2027,1,8,12)'
            seed = '' if preserve else f"localStorage.setItem('raid:magitech:valentine:v1',JSON.stringify({progress}));"
            if not preserve:
                # Switching away from "all letters" must not leave every
                # pilot unlocked in the next demonstration fixture.
                classes = json.dumps({card['pilot']: 1 for card in CARDS} if all_cards else {'adventurer': 1})
                seed += f"localStorage.setItem('raid:magitech:classLevels',JSON.stringify({classes}));"
            script = f'''<script>
window.__RAID_VALENTINE_PREVIEW__=true;
{{ const NativeDate=Date, start=performance.now(), base={clock_js};
  class PreviewDate extends NativeDate {{ constructor(...args) {{ super(...(args.length?args:[base+performance.now()-start])); }}
    static now() {{ return Math.floor(base+performance.now()-start); }} }} window.Date=PreviewDate; }}
try {{
  {seed}
  localStorage.setItem('raid:magitech:updatesSeenRelease','138');
  localStorage.setItem('raid:magitech:storyIntroSeen','1');
  localStorage.setItem('raid:magitech:guideSeen','1');
}} catch(e) {{}}
</script>'''
            html = (ROOT / 'lunapark-raid-magitech.html').read_text(encoding='utf-8')
            if html.count(BUILT_PREVIEW_GATE) != 1:
                return self.send('Не удалось подготовить пробу: нужна актуальная сборка RAID.'.encode(), 'text/plain; charset=utf-8', 503)
            html = html.replace(BUILT_PREVIEW_GATE, SERVER_PREVIEW_GATE, 1)
            return self.send(html.replace('<head>', '<head>' + script, 1).encode(), 'text/html; charset=utf-8')
        path = unquote(request.path).lstrip('/')
        allowed = path.startswith('miniapp_preview/assets/') or path.startswith('miniapp_preview/content/holidays/valentine/v1/') or path == 'miniapp_preview/intro_music.mp3'
        target = (ROOT / path).resolve()
        if not allowed or not target.is_relative_to(ROOT) or not target.is_file():
            return self.send(b'Not found', 'text/plain; charset=utf-8', 404)
        mime = mimetypes.guess_type(target.name)[0] or 'application/octet-stream'
        return self.send(target.read_bytes(), mime)

    def log_message(self, fmt, *args):
        pass

if __name__ == '__main__':
    port = int(os.environ.get('PORT', '8768'))
    print(f'February RAID preview listening on 0.0.0.0:{port}', flush=True)
    ThreadingHTTPServer(('0.0.0.0', port), Handler).serve_forever()
