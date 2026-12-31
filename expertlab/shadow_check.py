"""Studio preflight: no credentials sent, no valid article or publication request."""
import os
import urllib.request
import urllib.error
import stat


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def shadow_check(root):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    result = {}
    for path, data in (('ready', None), ('paper-shadow', b'{}')):
        try:
            request = urllib.request.Request('https://expertbot-mgiw.onrender.com/'+path, data=data,
                                             headers={'Content-Type':'application/json'})
            with opener.open(request, timeout=8) as response:
                result[path] = response.status
        except urllib.error.HTTPError as exc:
            result[path] = exc.code
            exc.close()
        except OSError:
            result[path] = 'unreachable'
    result['studio_key'] = bool(read_key(root))
    return result


def read_key(root):
    key = root/'paper-shadow.key'
    if key.exists():
        info = key.lstat()
        if info.st_uid==os.getuid() and info.st_mode==stat.S_IFREG|0o600 and info.st_size<=256:
            value = key.read_bytes().strip()
            if value.isascii() and len(value)>=32:
                return value.decode()
    return ''
