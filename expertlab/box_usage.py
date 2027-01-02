"""Fixed read-only InstaBox usage probe, separate from the memory bundle."""
import http.client
import json
import os
from pathlib import Path
import re

METRICS = '''
import os,json,time
from pathlib import Path
m = {r.split(':')[0]:int(r.split()[1]) for r in Path('/proc/meminfo').read_text().splitlines() if r.startswith(('MemTotal:', 'MemAvailable:'))}
out = dict(at=int(time.time()),uptime=int(float(Path('/proc/uptime').read_text().split()[0])),cpu=os.cpu_count(),load=os.getloadavg(),ram_kib=m)
for p in ('/','/data'):
    s=os.statvfs(p)
    out[p]=dict(total=s.f_blocks*s.f_frsize,free=s.f_bavail*s.f_frsize,used=(s.f_blocks-s.f_bfree)*s.f_frsize)
out['tx']=[int(r.split(':')[1].split()[8]) for r in Path('/proc/net/dev').read_text().splitlines()[2:] if r.split(':')[0].strip().startswith(('eth','en'))]
print(json.dumps(out))
'''


def filtered(data):
    if type(data) is not dict:
        return {}
    result = {}
    for k,v in data.items():
        if not re.fullmatch('[a-zA-Z_]{1,48}',k):
            continue
        if type(v) is dict:
            result[k] = filtered(v)
        elif type(v) in (int,float,bool) or (type(v) is str and (v.lower() in ('free','pro','team','builder','enterprise') or re.fullmatch('[0-9.]{1,20}',v))):
            result[k] = v
    return result


def usage(key):
    conn = http.client.HTTPSConnection('api.instabox.sh', timeout=12)
    try:
        conn.request('GET','/v1/usage',headers={'X-API-Key':key})
        res = conn.getresponse()
        return {'http':res.status,'usage':filtered(json.loads(res.read(131072))) if res.status==200 else {}}
    except Exception:
        return {'unavailable':True}
    finally:
        conn.close()


def guest():
    exec(METRICS,{})
    ident,name,key = studio_config(Path('/data/expertlab'))
    print(json.dumps(usage(key)))
    meta = studio_request(ident,key)
    if meta.get('id')==ident and meta.get('name')==name and meta.get('guestUser')=='user' and meta.get('state') in ('running','suspended'):
        result = studio_request(ident,key,program=METRICS)
        if result.get('exitCode')==0:
            print(json.dumps(json.loads(result['stdout'])))


def relay(raw):
    import base64
    import hashlib
    import letter
    import verify_vm
    if len(raw)>8192:
        raise ValueError('size')
    cert = base64.b64decode(raw[6:],validate=True).decode('ascii')
    key = os.environ['LAB_KEY']
    lab = usage(key)
    path = Path(__file__)
    code = path.with_name('studio.py').read_text()+'\n'+path.read_text()+'\nguest()'
    state,output = verify_vm.execute(os.environ['LAB_ID'],key,code)
    rows = [lab]+[json.loads(line) for line in output.splitlines()]
    letter.publish('reply',letter.encrypt(cert,dict(request=hashlib.sha256(raw.encode()).hexdigest(),rows=rows)))
