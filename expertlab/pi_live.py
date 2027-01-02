"""Run one fixed exam. Pass a disposable npm directory, never the project root."""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile


def run(folder, mode):
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)
        shutil.copyfile(Path(__file__).with_suffix('.mjs'),path/'pi_live.mjs')
        modules = folder.resolve()/'node_modules'
        (path/'node_modules').symlink_to(modules)
        with subprocess.Popen([shutil.which('node'),'--permission','--allow-fs-read='+tmp,
                               '--allow-fs-read='+str(modules),'pi_live.mjs'], cwd=tmp, env={},
                              stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as proc:
            try:
                for expected in ('start','offline','[1-9][0-9]{7}'):
                    value = proc.stdout.readline(32).strip()
                    if not re.fullmatch(expected,value):
                        raise ValueError('unexpected turn')
                    if mode == 'fixture':
                        row = {'stage':{'start':'registry','offline':'archive'}.get(value,'matched')}
                        if expected.startswith('['):
                            row['answer'] = value
                    else:
                        result = subprocess.run([sys.executable,Path(__file__).with_name('post.py'),'pi',mode+':'+value],
                                                stdout=subprocess.PIPE,text=True,timeout=140)
                        if result.returncode:
                            raise RuntimeError('mail stopped; recover original run')
                        row = json.loads(result.stdout)[0]
                    print({k:v for k,v in row.items() if k!='answer'},flush=True)
                    if row['stage'] not in ('registry','archive','matched'):
                        raise RuntimeError('trial stopped')
                    print(json.dumps(row),file=proc.stdin,flush=True)
                if proc.wait(timeout=10):
                    raise RuntimeError('agent failed')
            finally:
                if proc.poll() is None:
                    proc.kill()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    parser.add_argument('mode', choices=['fixture','plain','hint'])
    args = parser.parse_args()
    run(args.folder,args.mode)
