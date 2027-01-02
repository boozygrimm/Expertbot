"""Fixed lab host launcher. All editorial code runs unprivileged inside Docker."""
import json
import os
from pathlib import Path
import re
import stat
import subprocess


BASE = Path('/data/expertlab-paper')
IMAGE = 'python:3.13-slim-bookworm'
NAME = 'expertlab-paper-trial'


def private_dir(path):
    if path.resolve()!=path:
        raise ValueError('unexpected path')
    path.mkdir(mode=0o700,exist_ok=True)
    info = path.stat()
    if info.st_uid!=os.getuid() or info.st_mode & 0o077:
        raise ValueError('directory permissions')


def launch(mode, sha, digest, run, program):
    if mode not in ('prepare','multi','study','heroes','radar','catalogs','router-test') or not re.fullmatch('[0-9]+',run):
        raise ValueError('bad job')
    private_dir(BASE)
    work = BASE/'work'
    private_dir(work)
    if (work/'results'/run).exists():
        return {'stage':'existing','run':run}
    args = ['/usr/bin/docker','run','--detach','--rm','--name',NAME,'--log-driver=none',
            '--user',f'{os.getuid()}:{os.getgid()}','--cap-drop=ALL','--security-opt=no-new-privileges',
            '--read-only','--tmpfs','/tmp:rw,nosuid,nodev,size=512m','--memory=2g','--cpus=2',
            '--pids-limit=128','--env','HOME=/work','--mount',f'type=bind,src={work},dst=/work']
    if mode in ('multi','study','heroes','radar','catalogs','router-test'):
        env = BASE/'.env'
        if not env.exists():
            return {'stage':'needs_env'}
        info = env.lstat()
        if info.st_mode != stat.S_IFREG | 0o600 or info.st_uid!=os.getuid():
            return {'stage':'invalid_env'}
        args.extend(['--mount',f'type=bind,src={env},dst=/work/.env,readonly'])
    args.extend([IMAGE,'timeout','--kill-after=10','1250','python','-I','-c',program,sha,digest,run,mode])
    result = subprocess.run(args,capture_output=True,timeout=48)
    return dict(stage='started' if result.returncode==0 else 'docker_failed_or_busy',run=run)


def read_result(run,page):
    if not re.fullmatch('[0-9]+',run) or type(page)!=int or not 0<=page<=20:
        raise ValueError('bad result')
    folder = BASE/'work/results'/run
    if page==20 and (folder/'key.json').is_file() and folder.resolve()==folder:
        return dict(key=json.loads((folder/'key.json').read_text()))
    path = folder/(f'{page}.txt' if page else 'report.json')
    if path.resolve()!=path or not path.is_file() or path.stat().st_size>20000:
        return dict(stage='unavailable',run=run)
    text = path.read_text()
    return dict(run=run,page=page,text=text) if page else json.loads(text)
