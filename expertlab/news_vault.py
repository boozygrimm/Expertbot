"""Run inside lab as expertlab. Keep ciphertext; restore into a private temporary directory."""


def vault(root,tag,source):
    import zlib
    ident,name,key = studio_config(root)
    machine = studio_request(ident,key)
    if (machine.get('id'),machine.get('name'),machine.get('guestUser'))!=(ident,name,'user'):
        return dict(error='identity')
    cert = identity(root/'.attic')
    def request_part(offset):
        code = source+f'\nprint(json.dumps(run({tag!r},{cert!r},{offset})))'
        reply = studio_request(ident,key,program=code)
        if reply.get('exitCode')!=0 or any(reply.get(k) for k in ('stderr','truncated','timedOut')):
            raise ValueError('snapshot')
        return json.loads(reply['stdout'])
    start = time.monotonic()
    report = request_part(-1)
    if not 0<report['size']<=32*1024**2:
        raise ValueError('size')
    folder = root/'backups'
    folder.mkdir(mode=0o700,exist_ok=True)
    if folder.resolve()!=folder or folder.stat().st_mode & 0o077:
        raise ValueError('permissions')
    path = folder/('news-'+tag+'.cms')
    with os.fdopen(os.open(path,os.O_CREAT|os.O_APPEND|os.O_WRONLY|os.O_NOFOLLOW,0o600),'ab') as f:
        while f.tell()<report['size']:
            if time.monotonic()-start>41:
                return dict(report,offset=f.tell(),verified=False)
            block = base64.b64decode(request_part(f.tell())['chunk'],validate=True)
            if not block or len(block)>36000:
                raise ValueError('chunk')
            f.write(block)
            f.flush()
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=report['digest']:
        raise ValueError('digest')
    keys = root/'.attic/keys'
    files = json.loads(zlib.decompress(openssl('cms','-decrypt','-binary','-inform','DER','-inkey',keys/'key','-recip',keys/'cert',data=raw)))
    if len(files)!=report['core'] or not {'.env','state/editorial.db','state/channel-delivery.db'}<=files.keys():
        raise ValueError('incomplete')
    if tag=='courier1' and not {'paper-shadow.db','state/hourly.json','state/automatic.json','state/channel.json'}<=files.keys():
        raise ValueError('missing courier state')
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        for name,encoded in files.items():
            path = Path(tmp)/name
            if not path.resolve().is_relative_to(Path(tmp)) or path.resolve()!=path:
                raise ValueError('path')
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(base64.b64decode(encoded,validate=True))
            if name.endswith('.db'):
                with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)) as db:
                    if db.execute('PRAGMA integrity_check').fetchall()!=[('ok',)]:
                        raise ValueError('database')
                    if name=='state/channel-delivery.db' and db.execute("SELECT count(*) FROM posts WHERE status='sent'").fetchone()[0]!=report['sent']:
                        raise ValueError('journal')
            elif name.endswith('.json'):
                json.loads(path.read_bytes())
            elif name=='.env' and not all(k in {s.partition('=')[0] for s in path.read_text().splitlines()} for k in ('TELEGRAM_TOKEN','GEMINI_KEYS')):
                raise ValueError('config')
        if tag=='courier1':
            base = Path(tmp)
            with closing(sqlite3.connect((base/'state/channel-delivery.db').as_uri()+'?mode=ro',uri=True)) as db:
                db.execute('ATTACH DATABASE ? AS warehouse',((base/'paper-shadow.db').as_uri()+'?mode=ro',))
                total,matched = db.execute("""SELECT count(*),count(s.message) FROM handoffs h
                    LEFT JOIN warehouse.staged s ON s.event=h.event AND s.version=h.version
                    AND s.message=h.stored""").fetchone()
                missing = db.execute("""SELECT count(*) FROM posts p LEFT JOIN handoffs h ON p.event=h.event
                    WHERE p.status='delegated' AND h.event IS NULL""").fetchone()[0]
                if not total or total!=matched or missing:
                    raise ValueError('handoff mismatch')
                report['handoffs']=matched
    return dict(report,verified=True)
