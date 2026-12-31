"""Appended to studio.py under the existing lab account."""
import sys
import time


def transfer(remote):
    action,digest,data = json.load(sys.stdin)
    ident,name,key = studio_config(Path('/data/expertlab'))
    machine = studio_request(ident,key)
    if (machine.get('id'),machine.get('name'),machine.get('guestUser')) != (ident,name,'user'):
        return dict(error='identity')
    def invoke(op,offset=0,chunk=''):
        program = remote + f'\nentry({op!r},{digest!r},{offset},{chunk!r})'
        reply = studio_request(ident,key,program=program)
        if reply.get('exitCode')!=0 or any(reply.get(k) for k in ('stderr','truncated','timedOut')):
            return dict(error='exec',http=reply.get('status'),op=op)
        return json.loads(reply['stdout'])
    if action in ('private','stage','preview'):
        start = time.monotonic()
        result = invoke('size')
        while 'offset' in result and result['offset']<len(data):
            n = result['offset']
            if time.monotonic()-start>37:
                return dict(offset=n,total=len(data))
            result = invoke('append',n,data[n:n+48000])
        if 'offset' not in result:
            return result
    return invoke(action)
