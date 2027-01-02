"""Restore a live logical snapshot locally on the VM. Return only counts."""
import base64
import hashlib
import json
import lzma
import os
from pathlib import Path
import tempfile
import zlib


def drill(root, pair):
    data = pair.snapshot(root)
    raw = json.dumps(data,ensure_ascii=False).encode()
    compressed = zlib.compress(raw)
    with tempfile.TemporaryDirectory(dir=root) as temp:
        counts = pair.restore(json.loads(zlib.decompress(compressed)),Path(temp)/'copy')
    counts.update(bytes=len(raw), compressed=len(compressed),
                  cards=len(pair.cards.replay(data['journal']['events'])))
    return counts


def program():
    sources = {name: Path(__file__).with_name(name+'.py').read_text()
               for name in ('attic','cards','continuity','rehearsal')}
    bundle = base64.b85encode(lzma.compress(json.dumps(sources).encode())).decode()
    return '''import base64,json,lzma,sys,types,os
from pathlib import Path
os.umask(0o077)
for name,source in json.loads(lzma.decompress(base64.b85decode(%r))).items():
    module=sys.modules[name]=types.ModuleType(name)
    exec(source,module.__dict__)
print(json.dumps(module.drill(Path('/data/expertlab'),sys.modules['continuity'])))
''' % bundle


def relay(raw):
    import letter
    import verify_vm
    if len(raw)>8192:
        raise ValueError('size')
    cert = base64.b64decode(raw[6:],validate=True).decode('ascii')
    _,out = verify_vm.execute(os.environ['LAB_ID'],os.environ['LAB_KEY'],program())
    row = json.loads(out)
    if set(row) != {'memories','excluded','events','cards','bytes','compressed'} or any(
            type(n) is not int or n<0 for n in row.values()):
        raise ValueError('unexpected receipt')
    letter.publish('reply',letter.encrypt(cert,dict(request=hashlib.sha256(raw.encode()).hexdigest(),rows=[row])))
