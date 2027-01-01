import base64
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import attic
import letter
import verify_vm


class Exchange(unittest.TestCase):
    def test_isolated_processes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            db = attic.connect(root)
            with db:
                attic.put(db,dict(source='workshop:20261231T065931000000Z-52919852950',episode='private_52919852950'))
                attic.put(db,dict(source='private',episode='52919852950'))
            db.close()

            def execute(ident,key,code):
                self.assertNotIn('private_52919852950',code)
                self.assertLess(len(code.encode()), 48000)
                code = code.replace('/data/expertlab',str(root))
                return 'running',subprocess.check_output([sys.executable,'-I','-S','-c',code],text=True,stderr=subprocess.PIPE)

            def send(encoded):
                with patch.object(verify_vm,'execute',execute), patch('builtins.print') as log, patch.dict(os.environ,
                        LAB_ID='fixture',LAB_KEY='fixture',GITHUB_SHA='a'*40,GITHUB_RUN_ID='1',GITHUB_RUN_ATTEMPT='1'):
                    letter.relay(encoded)
                    notices = [dict(annotation_level='notice', message=' '.join(map(str,c.args)).split('::')[-1])
                               for c in log.call_args_list]
                    return letter.assemble(notices, ('reply' if encoded else 'address')+' '+'a'*40+' 1 1')

            cert = base64.b64decode(send('')).decode()
            self.assertEqual(cert,base64.b64decode(send('')).decode())
            for name in ('one','two'):
                home = root/name
                home.mkdir(mode=0o700)
                request = letter.ask(home,cert,'52919852950')
                answer = send(request)
                rows = letter.receive(home,request,answer)
                self.assertEqual(len(rows),1)
                self.assertEqual(rows[0]['episode'],'private_52919852950')
                self.assertNotIn('related',rows[0])
                with self.assertRaises(ValueError):
                    letter.receive(home,request+'x',answer)
            with self.assertRaises(subprocess.CalledProcessError):
                letter.receive(root/'one',request,answer)

            def make(action, data, nonce=None):
                return letter.encrypt(cert,dict(action=action,data=data,reply=letter.identity(home),
                                      sent=int(letter.time.time()),nonce=nonce or os.urandom(16).hex()))

            def roundtrip(packet):
                return letter.receive(home,packet,send(packet))

            import cards
            self.assertEqual(roundtrip(make('cards', {'op':'status'})), {'exists':False})
            self.assertEqual(roundtrip(make('cards', {'op':'seed'}))['added'], 78)
            self.assertEqual(roundtrip(make('cards', {'op':'seed'}))['added'], 0)
            update = dict(op='change', data=dict(key='test.1', id=1, version=1, fields=dict(status='research')))
            self.assertEqual(roundtrip(make('cards', update))['version'], 2)
            self.assertEqual(roundtrip(make('cards', update))['added'], 0)
            self.assertEqual(roundtrip(make('cards', {'op':'status'}))['events'], 79)
            journal = cards.download(lambda request: roundtrip(make('cards', request)))
            self.assertEqual(len(cards.unpack(journal)), 79)
            with self.assertRaises(subprocess.CalledProcessError):
                send(make('cards', {'op':'restore'}))
            self.assertEqual(roundtrip(make('studio','inventory')),[{'error':'not_configured'}])
            nonce = 'a'*32
            saved = make('remember',dict(source='fixture',episode='маяк'),nonce)
            send(saved)  # drop the first response
            key = roundtrip(saved)[0]['id']
            self.assertEqual(roundtrip(saved),[{'id':key}])
            with self.assertRaises(subprocess.CalledProcessError):
                send(make('remember',dict(source='fixture',episode='конфликт'),nonce))
            with self.assertRaises(subprocess.CalledProcessError):
                send(make('remember',dict(source='fixture',episode='откат',related=['bad'])))
            home = root/'one'
            second = roundtrip(make('remember',dict(source='fixture',episode='прилив',related=[key])))[0]['id']
            rows = roundtrip(make('trail','маяк'))
            self.assertEqual([r['path'] for r in rows],[[key],[key,second]])
            self.assertEqual(roundtrip(make('show',second))[0]['episode'],'прилив')
            self.assertFalse(roundtrip(make('trail','откат')))
            db = attic.connect(root)
            with db:
                attic.forget(db,key)
            db.close()
            with self.assertRaises(subprocess.CalledProcessError):
                send(saved)
            self.assertFalse(roundtrip(make('trail','маяк')))

    def test_split_notices(self):
        data = base64.b64encode(bytes(range(190))*150).decode()
        with patch('builtins.print') as log, patch.dict(os.environ,GITHUB_SHA='x',GITHUB_RUN_ID='8',GITHUB_RUN_ATTEMPT='1'):
            letter.publish('reply',data)
        items = [dict(annotation_level='notice',message=' '.join(map(str,c.args)).split('::')[-1])
                 for c in log.call_args_list]
        self.assertTrue(all(len(item['message'])<4096 for item in items))
        stamp = 'reply x 8 1'
        self.assertEqual(letter.assemble(reversed(items),stamp),data)
        for bad in (items[1:],items+items[:1],[*items[:-1],dict(items[-1],message=items[-1]['message'][:-4])]):
            with self.assertRaises(ValueError):
                letter.assemble(bad,stamp)
