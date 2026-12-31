"""Owner-only fixed installation. Bundle only public files from checked-out main."""
import base64
import os
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import verify_vm as vm


# Appended to CHECK: the original notebook must verify before any writes.
INSTALL = r'''
import base64, tempfile, subprocess
os.umask(0o077)

def directory(path):
    if path.resolve() != path:
        sys.exit(6)
    path.mkdir(mode=0o700, exist_ok=True)
    return path


def preserve(path, data):
    if not path.exists():
        with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
            staged = pathlib.Path(tmp)/'pending'
            staged.write_bytes(data)
            os.link(staged, path)
    if read(path, len(data)) != data:
        sys.exit(7)

release = directory(directory(root/'tools')/('attic-'+revision))
for name, source in sources.items():
    preserve(release/name, source.encode())

image = base64.b64decode(card, validate=True)
if len(image) != 246 or hashlib.sha256(image).hexdigest() != expected:
    sys.exit(8)
entry = '20261231T065931000000Z-52919852950'
folder = directory(directory(root/'artifacts')/entry)
preserve(folder/'first-light.png', image)
record = dict(id=entry, project='ExpertLab', recorded='2026-12-31T06:59:31+00:00',
              sha='518b302e2e1f12727cd39bf6febc921b29aed525', outcome='passed',
              question='Можно ли получить PNG от VM через GitHub Checks?',
              finding='Первый свет Чердака: окно 32×32. Запуск 52919852950, running → running. PNG получен и проверен в Arena.',
              next_step='Проверить пробуждение после естественной автопаузы.',
              files=[dict(name='first-light.png', size=len(image), sha256=expected)])
preserve(root/'research'/(entry+'.json'), (json.dumps(record, ensure_ascii=False, indent=2)+'\n').encode())

# Use clean processes, no shell and no private output to Actions.
def run(tool, *args):
    return subprocess.run([sys.executable,'-I','-S',str(release/tool),'--root',str(root),*args],
                          check=True, capture_output=True, timeout=15).stdout
run('workshop.py','verify')
run('attic.py','sync')
rows = [json.loads(line) for line in run('attic.py','recall','52919852950').splitlines()]
if not any(row['source']=='workshop:'+entry for row in rows):
    sys.exit(9)
print('attic-ready-v1')
'''


def bundle(revision):
    if not re.fullmatch('[a-f0-9]{40}', revision):
        raise ValueError('Expected full SHA')
    folder = Path(__file__).parent
    sources = {name: (folder/name).read_text(encoding='utf8') for name in ('attic.py','workshop.py')}
    encoded = base64.b64encode((folder/'first-light.png').read_bytes()).decode()
    vm.decode(encoded)
    return (vm.CHECK + f'\nrevision={revision!r}\nsources={sources!r}\ncard={encoded!r}\n'
            + f'expected={vm.SHA256!r}\n' + INSTALL)


if __name__ == '__main__':
    try:
        sha = os.environ['GITHUB_SHA']
        before, output = vm.execute(os.environ['LAB_ID'], os.environ['LAB_KEY'], bundle(sha))
        if output != 'verified-v1\nattic-ready-v1\n':
            sys.exit('No receipt')
        print('::notice title=ExpertLab::expertlab-v1 attic', sha, os.environ['GITHUB_RUN_ID'],
              os.environ['GITHUB_RUN_ATTEMPT'])
    except Exception:
        sys.exit('Installation result unknown; check before retry')
