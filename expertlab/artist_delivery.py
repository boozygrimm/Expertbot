"""Lab side. Only CMS ciphertext enters the studio command."""


def deliver_artist(root, action, job):
    import zlib
    ident, name, key = studio_config(root)
    machine = studio_request(ident, key)
    if (machine.get('id'), machine.get('name'), machine.get('guestUser')) != (ident, name, 'user'):
        return 'identity'

    def send(operation, packet=''):
        code = ART_INSTALL + '\nprint(json.dumps(install_art(Path("/data/expertbot-news-trial"),' + repr(operation) + ',' + repr(ART_SOURCE) + ',' + repr(packet) + ')))'
        packed = base64.b64encode(zlib.compress(code.encode())).decode()
        reply = studio_request(ident, key, program=f'import base64,zlib;exec(zlib.decompress(base64.b64decode({packed!r})))')
        if reply.get('exitCode') != 0 or any(reply.get(k) for k in ('stderr','truncated','timedOut')):
            raise ValueError('studio')
        return json.loads(reply['stdout'])

    if action == 'test':
        from datetime import datetime, timezone
        report = cloud_inventory(root)
        if not report.get('subscriptions', {}).get('empty') or not report.get('ai', {}).get('ok') or any(
                r.get('http') == 429 for r in report.values() if isinstance(r, dict)):
            return 'blocked'
        reason = reserve_flux(root.parent/'expertlab-cloud', job, datetime.now(timezone.utc).date().isoformat())
        if reason:
            return reason
    packet = ''
    if action == 'activate':
        folder = root.parent/'expertlab-cloud'
        path = folder/'artist.json'
        if path.resolve() != path or path.stat().st_mode != stat.S_IFREG | 0o600 or path.stat().st_uid != os.getuid():
            return 'permissions'
        data = json.loads(path.read_text())
        packet = encrypt(send('address'), dict(account=data['account'], token=data['token']))
    result = send(action, packet)
    return result if result in ('tested','failed','permissions','release','active','shared','revision','import','busy','changed','updated','existing','rolled_back','invalid') else 'unexpected'
