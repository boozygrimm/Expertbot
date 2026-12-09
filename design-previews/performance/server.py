from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote
import json, mimetypes, subprocess

ROOT = Path(__file__).resolve().parents[2]
# Snapshot of the released version; the worktree remains version B.
BEFORE = subprocess.check_output(['git', 'show', '87980716eca98b01497870e86d448685b03d928c:lunapark-raid-magitech.html'], cwd=ROOT).decode('utf-8')
AFTER = ROOT / 'lunapark-raid-magitech.html'
ALLOWED = {item['path'] for item in json.loads((ROOT / 'raid-manifest.json').read_text())['files']}
ALLOWED.discard('lunapark-raid-magitech.html')
INDEX = '''<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Проверка плавности RAID</title><style>
:root{color-scheme:dark;font-family:system-ui,sans-serif}*{box-sizing:border-box}body{margin:0;background:#0b1c1e;color:#e9f1e5;padding:22px}main{max-width:600px;margin:0 auto}h1{font-size:clamp(1.5rem,6vw,2.1rem);line-height:1.15;color:#fff4d6}p,li{line-height:1.55}a{display:block;border:1px solid #baa564;border-radius:12px;background:#1b3935;color:#fff4cf;padding:16px;margin:12px 0;text-decoration:none;font-weight:700}a:active{background:#315b51}.hint{padding:14px;border-radius:12px;background:#142f30;border:1px solid #34514a;color:#d3e5db;font-size:.93rem}.muted{color:#b9c9c0;font-size:.92rem}b{color:#ffe4a3}
</style></head><body><main><h1>Проверка плавности RAID</h1><p>Две версии запускают одинаковое тестовое поле. Можно сравнить их на телефоне без изменения настоящего забега.</p>
<a href="/a?api=off&amp;android=1">A · текущая версия</a><a href="/b?api=off&amp;android=1">B · с облегчённой отрисовкой</a>
<ol><li>Проведи длинную цепочку по верхним трём рядам. Отпусти и посмотри, как падают плитки.</li><li>Вернись назад и повтори в другой версии. Обновление страницы заново создаёт то же поле.</li></ol>
<div class="hint"><b>Важно:</b> это отдельная браузерная проверка, а не Android-приложение. Она приближена к его настройкам, но не заменяет проверку в WebView. Игровые сохранения и облако здесь не используются.</div><p class="muted">Если заметишь разницу, скажи, какая версия плавнее и когда именно появляются задержки.</p></main></body></html>'''
PRELUDE = r'''<script>(()=>{
function memoryStorage(){const v=new Map();return {get length(){return v.size},key(i){return [...v.keys()][i]??null},getItem(k){return v.has(String(k))?v.get(String(k)):null},setItem(k,x){v.set(String(k),String(x))},removeItem(k){v.delete(String(k))},clear(){v.clear()}}}
Object.defineProperty(window,'localStorage',{value:memoryStorage(),configurable:true});
Object.defineProperty(window,'sessionStorage',{value:memoryStorage(),configurable:true});
window.RaidAndroid={};
const oldFetch=window.fetch.bind(window);window.fetch=(input,...options)=>{const u=new URL(typeof input==='string'?input:input.url,location.href);if(u.origin!==location.origin||u.pathname.startsWith('/api/'))return Promise.reject(new TypeError('Offline test'));return oldFetch(input,...options)};
})();</script>'''
POSTLUDE = r'''<script>(()=>{
let tries=0;function start(){
 if(!window.RAID||!document.querySelector('.picker-card-btn:not(.locked)')){if(++tries<100)setTimeout(start,100);return;}
 RAID.suppressAutoStoryIntro();document.querySelector('#updates-close')?.click();
 document.querySelector('.picker-card-btn:not(.locked)').click();document.querySelector('.mech-go-button').click();document.querySelector('#region-emblem-launch').click();document.querySelector('#guide-close')?.click();
 RAID.newGame(2718);const r=RAID,s=r.state,a=s.board.slice();
 for(const i of [18,23,27,32])a[i]={type:'skull',skull:Object.assign(r.makeSkull(false,i===23,3),{atk:0,def:5,hp:55,maxHp:55,countdown:i===23?5:0,enteredTurn:-1})};
 for(let i=0;i<18;i++){if(i%4===0)a[i]={type:'skull',skull:Object.assign(r.makeSkull(false,i===8,3),{atk:0,def:5,hp:55,maxHp:55,countdown:i===8?5:0,enteredTurn:-1})};else a[i]={type:'sword'};}
 for(const i of [24,30,31])a[i]={type:'coin'};
 s.board=a;s.forceCoins=1;r.renderBoard();window.__abReady=true;
 setTimeout(()=>document.querySelector('#board')?.scrollIntoView({block:'nearest'}),100);
}start();})();</script>'''

class Handler(BaseHTTPRequestHandler):
 def send_body(self, body, mime):
  self.send_response(200)
  self.send_header('Content-Type', mime)
  self.send_header('Content-Length',str(len(body)))
  self.send_header('Cache-Control','no-store')
  self.send_header('X-Content-Type-Options','nosniff')
  self.end_headers();self.wfile.write(body)
 def do_GET(self):
  request=urlsplit(self.path); path=unquote(request.path)
  if path=='/': return self.send_body(INDEX.encode(),'text/html; charset=utf-8')
  if path in ('/a','/b'):
   if request.query!='api=off&android=1':
    self.send_response(302);self.send_header('Location',path+'?api=off&android=1');self.end_headers();return
   html=BEFORE if path=='/a' else AFTER.read_text()
   html=html.replace('<script>',PRELUDE+'<script>',1).replace('</body>',POSTLUDE+'</body>',1)
   html=html.replace('<title>RAID · Магия стали</title>',f'<title>Тест {path[-1].upper()} · RAID</title>',1)
   return self.send_body(html.encode(),'text/html; charset=utf-8')
  name=path.lstrip('/')
  if name not in ALLOWED: self.send_error(404);return
  file=(ROOT / name).resolve()
  if not file.is_file() or ROOT not in file.parents: self.send_error(404);return
  return self.send_body(file.read_bytes(),mimetypes.guess_type(file.name)[0] or 'application/octet-stream')

if __name__=='__main__':
 print('RAID performance preview listening on 0.0.0.0:8002',flush=True)
 ThreadingHTTPServer(('0.0.0.0',8002),Handler).serve_forever()
