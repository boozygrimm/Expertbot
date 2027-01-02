"""Trusted main only. Send public job parameters and encrypt the limited result."""
import base64
import zlib
import hashlib
import json
import os
from pathlib import Path
import re

import letter
import paper_job
import verify_vm


def relay(packet):
    item = json.loads(base64.b64decode(packet.removeprefix('paper:'),validate=True))
    args = item['operation'].split(':')
    folder = Path(__file__).parent
    sha, run = os.environ['GITHUB_SHA'], os.environ['GITHUB_RUN_ID']
    if item['sha']!=sha or not re.fullmatch('[0-9a-f]{40}',sha):
        raise ValueError('revision changed')
    program = (folder/'paper_lab.py').read_text()
    first = 1
    if len(args) == 2 and args[0] == 'radar' and re.fullmatch('[1-6]',args[1]):
        first = int(args.pop())
    if args in (['prepare'],['multi'],['study'],['heroes'],['radar'],['catalogs'],['router-test']):
        digest = paper_job.fingerprint(folder.parent)
        job = (folder/'paper_job.py').read_text()
        if args == ['catalogs']:
            import subprocess, sys
            defaults = json.loads(subprocess.check_output([sys.executable, '-I', '-c',
                'import json,runpy; m=runpy.run_path("models.py"); '
                'print(json.dumps(dict(groq=m["GROQ_FAST_MODELS"]+m["GROQ_STRONG_MODELS"]+m["GROQ_TRANSCRIBE_MODELS"], '
                'openrouter=[m["OPENROUTER_"+k+"_MODEL"] for k in ["TEXT","VISION","SUMMARY"]], '
                'gemini=[m["GEMINI_CHAT_MODEL"]])))'], cwd=folder.parent, env={}))
            study = 'DEFAULT_IDS='+repr(defaults)+'\n'+(folder/'provider_trial.py').read_text()
            job = 'STUDY='+repr(study)+'\n'+job
        elif args == ['router-test']:
            import ast
            tree = ast.parse((folder/'radar_trial.py').read_text())
            cases = ast.literal_eval(next(n.value for n in tree.body if isinstance(n, ast.Assign) and
                                          isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'CASES'))
            if len(cases) != 4 or any(len(c[2]) > 400 for c in cases):
                raise ValueError('unexpected controls')
            study = (folder/'cloud_radar.py').read_text().split('def cloud_radar(')[0]
            study += 'CONTROLS='+repr([c[2] for c in cases])+'\n'+(folder/'router_trial.py').read_text()
            job = 'STUDY='+repr(study)+'\n'+job
        elif args == ['radar']:
            study = f'FIRST={first}\n' + (folder/'radar_rules.py').read_text() + '\n' + (folder/'radar_trial.py').read_text()
            job = 'STUDY='+repr(study)+'\n'+job
        elif args in (['study'],['heroes']):
            job = 'STUDY='+repr((folder/('language_trial.py' if args==['study'] else 'heroes_trial.py')).read_text())+'\n'+job
        task = f'launch({args[0]!r},{sha!r},{digest!r},{run!r},{job!r})'
    elif args in (['install'],['start-alcocoola'],['duty'],['recent'],['mandarin'],['pause'],['shadow-check'],['mirror'],['courier']):
        digest = paper_job.fingerprint(folder.parent)
        remote = (folder/'paper_job.py').read_text().split("if __name__==")[0]+(folder/'news_release.py').read_text()
        if args==['courier']:
            shared = (folder/'warehouse.py').read_text()+'\n'+(folder/'shadow_check.py').read_text()
            files = {name:(folder.parent/'news_prototype'/name).read_text()
                     for name in ('editorial_preview.py', 'editorial_meeting.py')}
            worker = (folder.parent/'news_prototype/editorial_worker.py').read_bytes()
            worker_hash = hashlib.sha256(worker).hexdigest()
            # Send the changed region only; the installer checks the complete file.
            files['worker_region'] = worker[worker.index(b'            translation_stats = {}'):
                                             worker.index(b"                intake = _load(root / 'search-plan.json')")].decode()
            remote = shared+'\n'+(folder/'courier_install.py').read_text()
            # Only trusted main checkout files, compressed to fit both exec argv limits.
            bundle = base64.b64encode(zlib.compress(json.dumps(files, ensure_ascii=False).encode(), 9)).decode()
            remote += f"\nimport base64,zlib\nfiles=json.loads(zlib.decompress(base64.b64decode({bundle!r})))"
            remote += f"\nprint(json.dumps(activate(Path('/data/expertbot-news-trial'),files,{sha!r},{worker_hash!r})))"
        elif args==['mirror']:
            remote = mirror_source(folder)
        elif args==['shadow-check']:
            remote += '\n'+(folder/'warehouse.py').read_text()
            remote += '\n'+(folder/'shadow_check.py').read_text()
            remote += "\nprint(json.dumps(shadow_check(Path('/data/expertbot-news-trial'))))"
        elif args==['install']:
            remote += f"\nprint(json.dumps(install(Path('/data/expertbot-news-trial'),{sha!r},{digest!r})))"
        else:
            remote += '\n'+(folder/'news_duty.py').read_text()
            remote += f"\nprint(json.dumps(duty(Path('/data/expertbot-news-trial'),{args[0]!r},{digest!r})))"
        program = (folder/'studio.py').read_text()+"""
def release(source,requires_backup):
    root = Path('/data/expertlab')
    archive = root/'backups/news-preprod1.cms'
    if requires_backup and hashlib.sha256(archive.read_bytes()).hexdigest()!='e58919a396632f25ee5387bc7f79b1e7f98b813674d7ef09b75c2e7142bda283':
        return dict(error='backup')
    ident,name,key = studio_config(root)
    machine = studio_request(ident,key)
    if (machine.get('id'),machine.get('name'),machine.get('guestUser'))!=(ident,name,'user'):
        return dict(error='identity')
    reply = studio_request(ident,key,program=source)
    if reply.get('exitCode')!=0 or any(reply.get(k) for k in ('stderr','truncated','timedOut')):
        return dict(error='execution')
    return dict(stage=json.loads(reply['stdout']))
import hashlib
"""
        task = f"release({remote!r},{args[0] in ('install','start-alcocoola')})"
    elif args == ['providers']:
        program += '\n' + (folder/'provider_presence.py').read_text().split('def provider_presence(')[0]
        task = "dict(lab=provider_flags(BASE/'.env', pool=True))"
    elif args==['warehouse'] or re.fullmatch(r'(?:preview|private|stage):[0-9]{1,20}|(?:send|status):[0-9]{1,20}:[0-9a-f]{64}',item['operation']):
        remote = (folder/'paper_receiver.py').read_text()
        if args==['warehouse']:
            remote += '\n'+(folder/'warehouse.py').read_text()
        remote += '\nSOURCE='+repr(remote)
        transport = (folder/'studio.py').read_text()+'\n'+(folder/'paper_transport.py').read_text()
        transport += f'\nprint(json.dumps(transfer({remote!r})))'
        program = (folder/'paper_delivery.py').read_text()
        if args==['warehouse']:
            args = ['warehouse','52977965534','0735a1285927834a98986c7388c5da12c7c64382e363858aa61993b60d10cc9a']
        expected = args[2] if len(args)==3 else ''
        task = f'deliver({args[1]!r},{args[0]!r},{expected!r},{transport!r})'
    elif len(args)==3 and args[0]=='read' and re.fullmatch('[0-9]{1,20}',args[1]):
        task = f'read_result({args[1]!r},{int(args[2])!r})'
    else:
        raise ValueError('invalid operation')
    code = program + f'\nos.umask(0o077)\nprint(json.dumps({task},ensure_ascii=False))'
    _, output = verify_vm.execute(os.environ['LAB_ID'],os.environ['LAB_KEY'],code,paper=args[0] not in ('install','start-alcocoola','duty','recent','mandarin','pause','shadow-check','mirror','courier'))
    encoded = letter.encrypt(item['reply'],dict(request=hashlib.sha256(packet.encode()).hexdigest(),
                                               rows=[json.loads(output)]))
    letter.publish('reply',encoded)


def mirror_source(folder):
    # The active release supplies only its existing renderer and credential reader.
    paths = [folder/'warehouse.py', folder/'shadow_check.py',
             folder.parent/'news_prototype/paper_bridge.py', folder/'paper_mirror.py']
    script = '\n'.join(p.read_text().split("if __name__==")[0] for p in paths)
    script += """
try:
    run(check, storage_id, stage, studio_key, URL)
except Exception as exc:
    print(json.dumps(dict(error=type(exc).__name__)))
"""
    return """import json, subprocess
from pathlib import Path
root = Path('/data/expertbot-news-trial')
release = (root/'news').resolve().parent.parent
if not release.is_relative_to(root):
    raise ValueError('release')
script = 'import sys;sys.path.insert(0,'+repr(str(release))+')\\n'+""" + repr(script) + """
result = subprocess.run([root/'venv/bin/python','-I','-c',script],capture_output=True,text=True)
rows = []
for line in result.stdout.splitlines():
    if line in ('confirmed','unknown','ineligible','filtered','conflict','expired'):
        rows.append(line)
    elif line.startswith('{'):
        row = json.loads(line)
        if set(row) in ({'message','due','version'}, {'error'}):
            rows.append(row)
print(json.dumps(dict(rows=rows, exit=result.returncode)))
"""
