"""Read-only Cloudflare checks. Return only status codes and booleans."""

def cloud_inventory(root):
    import http.client
    import json
    import os
    import re
    import stat

    folder = root.parent / 'expertlab-cloud'
    path = folder / '.env'
    try:
        for item, check in ((folder, stat.S_ISDIR), (path, stat.S_ISREG)):
            info = item.lstat()
            if not check(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
                return {'configuration': 'permissions'}
        values = dict(line.split('=', 1) for line in path.read_text().splitlines() if line)
        account = values['CLOUDFLARE_ACCOUNT_ID']
        headers = {'X-Auth-Email': values['CLOUDFLARE_EMAIL'],
                   'X-Auth-Key': values['CLOUDFLARE_GLOBAL_API_KEY']}
        if not re.fullmatch('[a-fA-F0-9]{32}', account) or not all(
                re.fullmatch('[!-~]+', v) for v in headers.values()):
            return {'configuration': 'format'}
    except (OSError, KeyError, ValueError):
        return {'configuration': 'unreadable'}

    report = {}
    for name, suffix in [('account', ''), ('ai', '/ai/models/search?per_page=1'),
                         ('workers', '/workers/scripts'), ('kv', '/storage/kv/namespaces'),
                         ('d1', '/d1/database'), ('r2', '/r2/buckets'), ('pages', '/pages/projects')]:
        conn = http.client.HTTPSConnection('api.cloudflare.com', timeout=6)
        row = report[name] = {'ok': False}
        try:
            conn.request('GET', '/client/v4/accounts/' + account + suffix, headers=headers)
            response = conn.getresponse()
            row['http'] = response.status
            body = json.loads(response.read(1048576))
            if response.status == 200 and body.get('success') is True:
                row['ok'] = name != 'account' or body['result']['id'] == account
            else:
                code = body['errors'][0]['code']
                if type(code) is int:
                    row['code'] = code
        except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, IndexError, AttributeError):
            row['incomplete'] = True
        finally:
            conn.close()
        if name == 'account' and not row['ok'] or row.get('http') == 429:
            break
    return report
