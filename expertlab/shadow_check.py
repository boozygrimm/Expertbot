"""Authenticated studio preflight. Never return credentials or channel IDs."""
import hmac
import json
import urllib.request
import urllib.error

URL = 'https://expertbot-mgiw.onrender.com/paper-shadow'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def studio_key(path, purpose=b'Expertbot/paper-shadow/receipt/v1'):
    if path.resolve()!=path:
        raise ValueError('path')
    with path.open() as stream:
        value, = [line.split('=',1)[1].strip().strip('"\'') for line in stream
                  if line.startswith('VIDEO_WORKER_KEY=')]
    if len(value)<24:
        raise ValueError('worker key')
    return hmac.digest(value.encode(), purpose, 'sha256').hex()


def shadow_check(root):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    result = {}
    try:
        key = studio_key(root.parent/'video-prototype/.env')
    except (OSError, ValueError):
        return {'studio_key':False}
    for path, data in (('ready', None), ('paper-shadow', json.dumps({'probe':storage_id()}).encode())):
        try:
            request = urllib.request.Request('https://expertbot-mgiw.onrender.com/'+path, data=data,
                                             headers={'Content-Type':'application/json'})
            if data:
                request.add_header('Authorization','Bearer '+key)
            with opener.open(request, timeout=8) as response:
                result[path] = response.status
                if data and response.status==200:
                    info = json.loads(response.read(1024))
                    result['trial'] = info.get('trial') is True
                    result['storage_match'] = info.get('channel')==storage_id()
        except urllib.error.HTTPError as exc:
            result[path] = exc.code
            exc.close()
        except (OSError, ValueError):
            result[path] = 'unreachable'
    return result
