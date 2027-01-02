"""Read-only Cloudflare checks. Return only status codes and booleans."""

def art_permissions(groups):
    # Only report known labels, never IDs, token values or arbitrary names.
    return {label: sum(g.get('name') == 'Workers AI ' + label and
                       'com.cloudflare.api.account' in (g.get('scopes') or [])
                       for g in groups) for label in ('Read', 'Edit', 'Write')}


def cloud_inventory(root, probe=False, issue=False, check=False, job='default', passport=False, radar=False):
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

    if passport:
        return cloud_passport(account, headers)
    groups = []
    report = {}
    for name, suffix in [('account', ''), ('subscriptions', '/subscriptions'), ('ai', '/ai/models/search?per_page=1'),
                         ('workers', '/workers/scripts'), ('kv', '/storage/kv/namespaces'),
                         ('d1', '/d1/database'), ('r2', '/r2/buckets'), ('pages', '/pages/projects'),
                         ('permissions', '/tokens/permission_groups'), ('tokens', '/tokens?per_page=50')]:
        conn = http.client.HTTPSConnection('api.cloudflare.com', timeout=6)
        row = report[name] = {'ok': False}
        try:
            conn.request('GET', '/client/v4/accounts/' + account + suffix, headers=headers)
            response = conn.getresponse()
            row['http'] = response.status
            body = json.loads(response.read(1048576))
            if response.status == 200 and body.get('success') is True:
                row['ok'] = name != 'account' or body['result']['id'] == account
                if name in ('permissions', 'tokens'):
                    items = body['result']
                    if not isinstance(items, list) or not all(isinstance(i, dict) for i in items):
                        row['ok'] = False
                        continue
                    if name == 'permissions':
                        row['account_groups'] = art_permissions(items)
                        groups = items
                    else:
                        row['named'] = sum(i.get('name') == 'Alkokula-Art' for i in items)
                        row['complete'] = body.get('result_info', {}).get('total_count') == len(items)
                if name == 'subscriptions' and isinstance(body['result'], list):
                    row['empty'] = not body['result'] and not body.get('result_info', {}).get('total_count', 0)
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
    if radar:
        return cloud_radar(folder, account, report, CF_CONTROLS)
    if probe and report.get("subscriptions", {}).get("empty") and report.get("ai", {}).get("ok") and not any(r.get("http") == 429 for r in report.values()):
        report["flux"] = cloud_probe(folder, account, headers, job)
    if check and report.get("subscriptions", {}).get("empty") and report.get("tokens", {}).get("named") == 1 and report.get("ai", {}).get("ok") and not any(r.get("http") == 429 for r in report.values()):
        report["bearer"] = check_artist(folder, account, job)
    if issue:
        report["artist"] = issue_artist(folder, account, headers, report, groups)
    return report


def reserve_flux(folder, job, day):
    import sqlite3
    from contextlib import closing
    with closing(sqlite3.connect(folder / 'flux-budget.sqlite')) as db, db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS attempts(job TEXT PRIMARY KEY, day TEXT NOT NULL)')
        if db.execute('SELECT 1 FROM attempts WHERE job=?', (job,)).fetchone():
            return 'duplicate'
        used = db.execute('SELECT count(*) FROM attempts WHERE day=?', (day,)).fetchone()[0]
        if used + int((folder / ('flux-test-' + day)).exists()) >= 10:
            return 'daily_limit'
        db.execute('INSERT INTO attempts VALUES (?,?)', (job, day))
        return None


def cloud_probe(folder, account, headers, job='default'):
    import base64
    import datetime
    import http.client
    import json
    import struct
    import zlib

    day = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    try:
        reason = reserve_flux(folder, job, day)
    except Exception:
        reason = 'storage'
    if reason:
        return {'reserved': False, 'reason': reason}
    conn = http.client.HTTPSConnection('api.cloudflare.com', timeout=55)
    result = {'valid': False}
    try:
        fields = dict(prompt='Watercolor painting of a blue shark reading a newspaper at a cafe',
                      width='1024', height='1024')
        data = ''.join(f'--LabFlux\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'
                       for k, v in fields.items()) + '--LabFlux--\r\n'
        conn.request('POST', '/client/v4/accounts/' + account + '/ai/run/@cf/black-forest-labs/flux-2-klein-4b',
                     data, {**headers, 'Content-Type': 'multipart/form-data; boundary=LabFlux'})
        response = conn.getresponse()
        result['http'] = response.status
        raw = response.read(16 * 1024 * 1024)
        if response.status != 200:
            code = json.loads(raw)['errors'][0]['code']
            if type(code) is int:
                result['code'] = code
            return result
        if raw.startswith(b'{'):
            raw = base64.b64decode(json.loads(raw)['result']['image'], validate=True)
        if raw.startswith(b'\x89PNG\r\n\x1a\n') and raw.endswith(b'IEND\xaeB`\x82'):
            pos = 8
            while pos < len(raw):
                end = pos + 8 + struct.unpack_from('>I', raw, pos)[0]
                if zlib.crc32(raw[pos+4:end]) != struct.unpack_from('>I', raw, end)[0]:
                    return result
                pos = end + 4
            result['valid'] = pos == len(raw) and struct.unpack_from('>II', raw, 16) == (1024, 1024)
        elif raw.startswith(b'\xff\xd8\xff') and raw.endswith(b'\xff\xd9'):
            result['valid'] = any(tag + b'\x00\x11\x08\x04\x00\x04\x00' in raw for tag in (b'\xff\xc0', b'\xff\xc2'))
        result['bytes'] = len(raw)
    except Exception:
        result['incomplete'] = True
    finally:
        conn.close()
    return result


def issue_artist(folder, account, headers, report, groups):
    import http.client
    import json
    import os
    import re

    tokens = report.get('tokens', {})
    writes = [g['id'] for g in groups if art_permissions([g])['Write'] and
              re.fullmatch('[a-f0-9]{32}', g.get('id', ''))]
    if not (len(writes) == 1 and art_permissions(groups)['Write'] == 1 and
            tokens.get('complete') and tokens.get('named') == 0 and
            report.get('subscriptions', {}).get('empty') and
            all(report.get(k, {}).get('ok') for k in ('account', 'ai', 'tokens', 'permissions'))):
        return {'state': 'blocked'}
    endpoint = '/client/v4/accounts/' + account
    policy = dict(effect='allow', resources={'com.cloudflare.api.account.' + account: '*'},
                  permission_groups=[{'id': writes[0]}])
    result = {'state': 'reserved'}
    try:
        # Never retry an ambiguous POST, even if listing is eventually consistent.
        fd = os.open(folder / 'artist.json', os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd, 'w') as out:
            conn = http.client.HTTPSConnection('api.cloudflare.com', timeout=12)
            try:
                result['state'] = 'uncertain'
                conn.request('POST', endpoint + '/tokens', json.dumps(dict(name='Alkokula-Art', policies=[policy])),
                             {**headers, 'Content-Type': 'application/json'})
                response = conn.getresponse()
                result['http'] = response.status
                data = json.loads(response.read(131072))
                if response.status not in (200, 201) or data.get('success') is not True:
                    code = data['errors'][0]['code']
                    if type(code) is int:
                        result['code'] = code
                    return result
                token = data['result']['value']
                if not re.fullmatch('[a-zA-Z0-9._~-]{20,512}', token):
                    return result
                json.dump(dict(account=account, token=token, id=data['result']['id']), out)
                out.flush()
                os.fsync(out.fileno())
                result['state'] = 'saved'
            finally:
                conn.close()
        conn = http.client.HTTPSConnection('api.cloudflare.com', timeout=12)
        try:
            conn.request('GET', endpoint + '/ai/models/search?per_page=1',
                         headers={'Authorization': 'Bearer ' + token})
            response = conn.getresponse()
            result['catalog'] = response.status
            result['verified'] = response.status == 200 and json.loads(response.read(1048576)).get('success') is True
        finally:
            conn.close()
    except Exception:
        result['incomplete'] = True
    return result


def check_artist(folder, account, job='default'):
    import http.client
    import json
    import os
    import re
    import stat

    result = {}
    try:
        path = folder / 'artist.json'
        info = path.lstat()
        if info.st_uid != os.getuid() or info.st_mode != stat.S_IFREG | 0o600:
            return {'error': 'permissions'}
        data = json.loads(path.read_text())
        if data['account'] != account or not re.fullmatch('[a-zA-Z0-9._~-]{20,512}', data['token']):
            return {'error': 'configuration'}
        headers = {'Authorization': 'Bearer ' + data['token']}
        for name, suffix in [('verify', '/tokens/verify'), ('catalog', '/ai/models/search?per_page=1')]:
            conn = http.client.HTTPSConnection('api.cloudflare.com', timeout=8)
            try:
                conn.request('GET', '/client/v4/accounts/' + account + suffix, headers=headers)
                response = conn.getresponse()
                result[name] = response.status
                if response.status == 429:
                    return result
                if name == 'verify' and response.status == 200:
                    body = json.loads(response.read(65536))['result']
                    result['active'] = body['id'] == data['id'] and body['status'] == 'active'
            finally:
                conn.close()
        if result.get('active'):
            result['flux'] = cloud_probe(folder, account, headers, job)
    except Exception:
        result['incomplete'] = True
    return result
