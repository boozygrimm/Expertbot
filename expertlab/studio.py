"""Fixed studio inventory, executed only inside the lab. No shell or remote paths from mail."""
import http.client
import json
import os
from pathlib import Path
import re
import stat


INVENTORY = r'''
import json, os, stat

def disk(path):
    fs = os.statvfs(path)
    return [fs.f_blocks*fs.f_frsize,fs.f_bavail*fs.f_frsize]

def directory(path):
    try:
        mode = os.lstat(path).st_mode
    except FileNotFoundError:
        return 'missing'
    return 'directory' if stat.S_ISDIR(mode) else 'other'

print(json.dumps(dict(root=disk('/'),data=disk('/data'),
                      news=directory('/data/expertbot-news-trial'),
                      video=directory('/data/video-prototype'))))
'''


GROUPS = ('news','video','voice','docker','backups','cache','other')
KINDS = ('database','archive','config','media','state','cache','packages','logs','weights','libraries','transfer','swap','swap_name','large','other','directories')
COUNTERS = ('errors','links','mounts','special','duplicates','limited','shared','denied','swap_unknown','large_root','large_nested','max_bytes','root_denied') + tuple(f'{g}_{k}' for g in GROUPS for k in ('errors','duplicates','links'))

STORAGE = f'groups={GROUPS!r}\nkinds={KINDS!r}\ncounters={COUNTERS!r}\n' + r'''
import json, os, stat, time

os.nice(10)
end = time.monotonic()+25
flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
stats = dict.fromkeys(counters,0)
totals = {g:{k:[0,0,0] for k in kinds} for g in groups}
seen = {}
remaining = 300000

swaps = set()
try:
    with open('/proc/swaps') as active:
        for line in list(active)[1:]:
            path = line.split()[0]
            if path.startswith('/data/'):
                swaps.add(path)
except (OSError,IndexError):
    stats['swap_unknown'] = 1

def kind(name, parent):
    name = name.lower()
    if name in ('swap','swapfile','.swap','.swapfile','swap.img','swap.file'):
        return 'swap_name'
    if name.endswith(('.db','.sqlite','.sqlite3','-wal','-shm','-journal','.bson')):
        return 'database'
    if name.startswith('.env') or name.endswith(('.env','.pem','.key','.ini','.toml','.yaml','.yml')):
        return 'config'
    if name.endswith(('.tar','.zip','.gz','.xz','.bz2','.zst','.7z','.bak','.dump')):
        return 'archive'
    if name.startswith('lab-') and name.endswith('.b64'):
        return 'transfer'
    if name.endswith(('.safetensors','.onnx','.ckpt','.pth','.pt','.gguf','.tflite','.bin')) or parent=='weights':
        return 'weights'
    if name.endswith(('.so','.a','.dll')) or '.so.' in name:
        return 'libraries'
    if parent:
        return parent
    if name.endswith(('.mp4','.mov','.webm','.jpg','.png','.jpeg','.webp','.mp3','.wav','.ogg','.opus')):
        return 'media'
    if name.endswith(('.json','.jsonl','.csv')):
        return 'state'
    return 'logs' if name.endswith('.log') else 'other'

class Limit(Exception): pass

def walk(fd, depth=0, group='other', parent=None, prefix='/data'):
    global remaining
    with os.scandir(fd) as entries:
        for item in entries:
            if remaining<=0 or time.monotonic()>=end:
                raise Limit
            remaining -= 1
            bucket = group if depth else {'expertbot-news-trial':'news','video-prototype':'video',
                'teratts-test':'voice','silero':'voice','docker':'docker','containerd':'docker',
                'backup':'backups','backups':'backups','.cache':'cache','cache':'cache'}.get(item.name,'other')
            try:
                info = item.stat(follow_symlinks=False)
                if stat.S_ISLNK(info.st_mode):
                    stats['links']+=1
                    stats[bucket+'_links']+=1
                    continue
                if info.st_dev != device:
                    stats['mounts']+=1
                    continue
                directory = stat.S_ISDIR(info.st_mode)
                if not directory and not stat.S_ISREG(info.st_mode):
                    stats['special']+=1
                    continue
                if directory or info.st_nlink>1:
                    if info.st_ino in seen:
                        stats['duplicates']+=1
                        stats[bucket+'_duplicates']+=1
                        stats['shared']+=int(seen[info.st_ino]!=bucket)
                        continue
                    seen[info.st_ino]=bucket
                path = prefix+'/'+item.name
                category = 'directories' if directory else kind(item.name,parent)
                if not directory and path in swaps:
                    category = 'swap'
                if bucket=='other' and not directory and info.st_size>=128*1024**2:
                    stats['large_nested' if depth else 'large_root']+=1
                    stats['max_bytes']=max(stats['max_bytes'],info.st_size)
                    if category=='other':
                        category='large'
                row = totals[bucket][category]
                row[0]+=1
                row[1]+=info.st_size
                row[2]+=info.st_blocks*512
                if directory:
                    if depth>=48:
                        stats['limited']+=1
                        continue
                    category = parent
                    if item.name in ('hf','huggingface','blobs') and bucket=='voice':
                        category = 'weights'
                    elif item.name in ('.venv','venv','node_modules','site-packages'):
                        category = 'packages'
                    elif item.name in ('cache','.cache','__pycache__'):
                        category = 'cache'
                    child = os.open(item.name,flags,dir_fd=fd)
                    try:
                        if os.path.samestat(info,os.fstat(child)):
                            walk(child,depth+1,bucket,category,path)
                        else:
                            stats['errors']+=1
                            stats[bucket+'_errors']+=1
                    finally:
                        os.close(child)
            except OSError as exc:
                stats['errors']+=1
                stats[bucket+'_errors']+=1
                stats['denied']+=int(isinstance(exc,PermissionError))
                stats['root_denied']+=int(isinstance(exc,PermissionError) and depth==0)

root = os.open('/data',flags)
try:
    device = os.fstat(root).st_dev
    walk(root)
except Limit:
    stats['limited']+=1
finally:
    os.close(root)
print(json.dumps(dict(totals=totals,stats=stats)))
'''


def storage_report(data):
    if set(data)!= {'totals','stats'} or set(data['stats'])!=set(COUNTERS) or set(data['totals'])!=set(GROUPS):
        raise ValueError('unexpected report')
    values = list(data['stats'].values())
    for rows in data['totals'].values():
        if set(rows)!=set(KINDS):
            raise ValueError('unexpected category')
        for row in rows.values():
            if type(row) is not list or len(row)!=3:
                raise ValueError('unexpected row')
            values.extend(row)
    if not all(type(n) is int and 0<=n<2**63 for n in values):
        raise ValueError('invalid counter')
    return data


def studio_config(root):
    path = root/'.studio.env'
    with os.fdopen(os.open(path,os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK),'rb') as stream:
        info = os.fstat(stream.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or info.st_mode & 0o077 or info.st_size > 4096):
            raise ValueError('permissions')
        lines = stream.read(4097).decode().splitlines()
    config = dict(line.split('=',1) for line in lines)
    if len(lines)!=3 or set(config)!={'STUDIO_ID','STUDIO_NAME','STUDIO_KEY'}:
        raise ValueError('configuration')
    ident,name,key = (config[k] for k in ('STUDIO_ID','STUDIO_NAME','STUDIO_KEY'))
    if (not re.fullmatch('m_[a-z2-7]{26}',ident) or not name or name=='expertlab'
            or not re.fullmatch('[!-~]+',key)):
        raise ValueError('configuration')
    return ident,name,key


def studio_request(ident,key,command=False,*,program=None):
    conn = http.client.HTTPSConnection('api.instabox.sh',timeout=70)
    try:
        path = '/v1/machines/'+ident
        body = json.dumps({'argv':['/usr/bin/python3','-I','-S','-c',program or (STORAGE if command=='storage' else INVENTORY)]}) if command or program else None
        conn.request('POST' if body else 'GET',path+('/exec' if body else ''),body=body,
                     headers={'X-API-Key':key,'Content-Type':'application/json'})
        response = conn.getresponse()
        if response.status != 200:
            return {'error':'http','status':int(response.status)}
        raw = response.read(65537)
        if len(raw)>65536:
            raise ValueError('oversize')
        return json.loads(raw)
    finally:
        conn.close()


def studio_inventory(root, storage=False):
    try:
        ident,name,key = studio_config(root)
    except FileNotFoundError:
        return {'error':'not_configured'}
    except (OSError,ValueError):
        return {'error':'invalid_config'}
    phase = 'metadata'
    try:
        machine = studio_request(ident,key)
        if machine.get('error')=='http':
            return {'error':phase,'status':int(machine['status'])}
        if machine.get('id')!=ident or machine.get('name')!=name or machine.get('guestUser')!='user':
            return {'error':'unexpected_machine'}
        state = machine.get('state')
        if state not in ('running','suspended'):
            return {'error':'unavailable'}
        phase = 'inventory'
        result = studio_request(ident,key,'storage' if storage else True)
        if result.get('error')=='http':
            return {'error':phase,'status':int(result['status'])}
        if result.get('exitCode')!=0 or any(result.get(k) for k in ('stderr','timedOut','truncated')):
            return {'error':'execution'}
        data = json.loads(result['stdout'])
        if storage:
            return storage_report(data)
        for field in ('root','data'):
            total,free = data[field]
            if type(total)!=int or type(free)!=int or not 0<=free<=total:
                raise ValueError('size')
        if any(data[k] not in ('directory','missing','other') for k in ('news','video')):
            raise ValueError('directory')
        return dict(state_before=state,**{k:data[k] for k in ('root','data','news','video')})
    except Exception:
        return {'error':phase}
