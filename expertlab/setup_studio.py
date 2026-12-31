"""One-time interactive setup on the lab VM only. Never overwrite an existing key."""
import getpass
import os
from pathlib import Path
import sys
import tempfile

from studio import studio_config


def setup(root):
    ident = input('Studio machine ID: ').strip()
    name = input('Studio machine name: ').strip()
    key = getpass.getpass('Studio API key (hidden): ').strip()
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        staged = Path(tmp)/'.studio.env'
        staged.touch(mode=0o600)
        staged.write_text(f'STUDIO_ID={ident}\nSTUDIO_NAME={name}\nSTUDIO_KEY={key}\n')
        studio_config(Path(tmp))
        os.link(staged, root/'.studio.env')


if __name__ == '__main__':
    os.umask(0o077)
    root = Path('/data/expertlab')
    if not sys.stdin.isatty() or os.getuid()==0 or root.stat().st_uid != os.getuid():
        sys.exit('Use a lab terminal as expertlab')
    try:
        setup(root)
    except FileExistsError:
        sys.exit('Existing configuration left unchanged')
    except (ValueError,OSError):
        sys.exit('Check ID, name and permissions')
    print('Studio configuration saved')
