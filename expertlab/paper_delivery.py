"""Run on the laboratory host. Only data crosses from the paper container to studio."""
import os
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import zlib


def package(work, run):
    folder = work/'results'/run
    state = work/'state'
    report = json.loads((folder/'report.json').read_text())
    pages = json.loads((state/'preview.json').read_text())['messages']
    if (report['run'] != run or report['result'] != 'preview' or len(pages)!=report['pages']
            or any((folder/f'{i}.txt').read_text()!=page for i,page in enumerate(pages,1))):
        raise ValueError('preview changed')
    raw = (state/'channel-plan.json').read_bytes()
    plan = json.loads(raw)
    titles = [i['rich_message']['blocks'][0]['text'] for i in plan['items'] if 'index' not in i]
    if (not titles or len(titles)!=report['stats']['included'] or len(set(titles))!=len(titles)
            or not all(t in '\n'.join(pages) for t in titles)):
        raise ValueError('different plan')
    return hashlib.sha256(raw).hexdigest(), base64.b64encode(zlib.compress(raw)).decode(), titles


def experiment(work,run):
    folder = work/'results'/run
    report = json.loads((folder/'report.json').read_text())
    if report['stage']!='done' or report['pages']!=14 or not (folder/'key.json').is_file():
        raise ValueError('not ready')
    messages = [(folder/f'{i}.txt').read_text() for i in range(1,15)]
    raw = json.dumps(dict(experiment=messages),ensure_ascii=False).encode()
    return hashlib.sha256(raw).hexdigest(),base64.b64encode(zlib.compress(raw)).decode(),[]


def deliver(run, action, expected, transport):
    try:
        digest, data, titles = (experiment if action=="private" else package)(Path("/data/expertlab-paper/work"),run)
    except (OSError,ValueError,KeyError) as exc:
        return dict(error="package",reason=type(exc).__name__)
    if expected and digest!=expected:
        return dict(error='changed')
    payload = json.dumps([action,digest,data if action in ('stage','private','preview') else ''])
    result = subprocess.run(['/usr/bin/sudo','-n','-u','expertlab','--','/usr/bin/python3','-I','-S','-c',transport],
                            input=payload,text=True,capture_output=True)
    if result.returncode:
        return dict(error='transport',digest=digest)
    return dict(json.loads(result.stdout),digest=digest,titles=titles)
