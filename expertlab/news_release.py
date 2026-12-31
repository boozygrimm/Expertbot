"""Install verified newspaper code only. No environment reads, collection, timers or Telegram."""
import fcntl
import shutil


def install(root,sha,expected):
    os.umask(0o077)
    if root.resolve()!=root or root.stat().st_uid!=os.getuid() or root.stat().st_mode & 0o077:
        return 'permissions'
    if os.getloadavg()[0]>=2 or shutil.disk_usage(root).free<5*1024**3:
        return 'capacity'
    with (root/'bootstrap.lock').open('rb') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if any((root/'state'/f).exists() for f in ('PAUSE','automatic.json','hourly.json')):
            return 'active_or_paused'
        active = root/'news'
        previous = root/'previous'
        backup = root.parent/'news-rollback-preprod1/restore/news'
        if not active.is_symlink() or not backup.is_symlink() or not active.resolve().is_relative_to(root):
            return 'missing_snapshot'
        if fingerprint(active.resolve().parent.parent)==expected:
            return 'current'
        if os.readlink(active)!=os.readlink(backup) or (previous.exists() and not previous.is_symlink()):
            return 'changed'
        with tempfile.TemporaryDirectory(dir=root) as tmp:
            code = Path(tmp)/'release'
            code.mkdir()
            with urllib.request.urlopen('https://codeload.github.com/boozygrimm/Expertbot/tar.gz/'+sha,timeout=20) as stream:
                unpack(stream,code,sha,expected)
            (code/'news_prototype/trial.sh').chmod(0o700)
            py = root/'venv/bin/python'
            for args in (['-m','news_prototype.editorial_worker','check'],['-c','from news_prototype import editorial_env, editorial_publish, editorial_art, editorial_hourly, editorial_manual, editorial_cycle, editorial_translation, editorial_links']):
                subprocess.run([py,'-E','-s',*args],cwd=code,capture_output=True,check=True,timeout=10)
            dest = root/('release.'+sha)
            if dest.exists():
                return 'inspect_existing'
            code.rename(dest)
            old = Path(tmp)/'old'
            old.symlink_to(os.readlink(active))
            new = Path(tmp)/'new'
            new.symlink_to(dest/'news_prototype/trial.sh')
            old.replace(previous)
            new.replace(active)
            return 'installed'
