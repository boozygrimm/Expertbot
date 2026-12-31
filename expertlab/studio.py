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


def studio_request(ident,key,command=False):
    conn = http.client.HTTPSConnection('api.instabox.sh',timeout=70)
    try:
        path = '/v1/machines/'+ident
        body = json.dumps({'argv':['/usr/bin/python3','-I','-S','-c',INVENTORY]}) if command else None
        conn.request('POST' if command else 'GET',path+('/exec' if command else ''),body=body,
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


def studio_inventory(root):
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
        result = studio_request(ident,key,True)
        if result.get('error')=='http':
            return {'error':phase,'status':int(result['status'])}
        if result.get('exitCode')!=0 or any(result.get(k) for k in ('stderr','timedOut','truncated')):
            return {'error':'execution'}
        data = json.loads(result['stdout'])
        for field in ('root','data'):
            total,free = data[field]
            if type(total)!=int or type(free)!=int or not 0<=free<=total:
                raise ValueError('size')
        if any(data[k] not in ('directory','missing','other') for k in ('news','video')):
            raise ValueError('directory')
        return dict(state_before=state,**{k:data[k] for k in ('root','data','news','video')})
    except Exception:
        return {'error':phase}
