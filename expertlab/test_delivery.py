import base64
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zlib

import paper_delivery as lab
import paper_receiver as studio


class Delivery(unittest.TestCase):
    def test_embedded_host(self):
        scope = {}
        exec(Path(lab.__file__).read_text(),scope)
        self.assertIn("os",scope)
        self.assertEqual(scope["deliver"]("0","stage","","")["error"],"package")

    def test_staging_is_resumable_and_bound_to_preview(self):
        with tempfile.TemporaryDirectory() as d, patch.object(studio,'ROOT',Path(d)):
            root = Path(d)
            folder = root/'results/123'
            folder.mkdir(parents=True)
            (root/'state').mkdir()
            (folder/'report.json').write_text(json.dumps(dict(run='123',result='preview',pages=1,stats=dict(included=1))))
            (folder/'1.txt').write_text('Hello')
            (root/'state/preview.json').write_text(json.dumps(dict(messages=['Hello'])))
            raw = json.dumps(dict(items=[dict(rich_message=dict(blocks=[dict(text='Hello')]))])).encode()
            (root/'state/channel-plan.json').write_bytes(raw)
            digest,data,titles = lab.package(root,'123')
            self.assertEqual(titles,['Hello'])
            self.assertEqual(digest,hashlib.sha256(raw).hexdigest())
            for _ in range(2):
                self.assertEqual(studio.receiver('append',digest,0,data[:10]),dict(offset=10))
            studio.receiver('append',digest,10,data[10:])
            self.assertEqual(zlib.decompress(base64.b64decode(next(root.glob('*.b64')).read_bytes())),raw)
            (folder/'1.txt').write_text('Other')
            with self.assertRaises(ValueError):
                lab.package(root,'123')

    def test_blind(self):
        import language_trial,random
        variants = {k:dict(headline='h',body='t') for k in ('a','b','c','d')}
        texts,key = language_trial.blind([variants]*3+[dict(list(variants.items())[:2])],random.Random(7))
        self.assertEqual(len(key),14)
        self.assertTrue(all(t.startswith('Проба ') for t in texts))
        self.assertEqual(set(key[:4]),set(variants))

    def test_illustrated_private_only(self):
        from types import SimpleNamespace
        from unittest.mock import Mock
        import sys
        uid = 73
        fake = Mock(side_effect=[dict(type='private',id=uid),dict(chat=dict(id=uid),message_id=7),
                                 dict(type='private',id=uid),dict(type='channel',id=-55)])
        pub = SimpleNamespace(prepare=lambda item: ('headline','rich',{'image':1}), telegram=lambda *_:fake)
        env = SimpleNamespace(read=lambda _:dict(NEWS_OWNER_ID=str(uid),TELEGRAM_TOKEN='fixture'))
        modules = {'news_prototype': SimpleNamespace(editorial_publish=pub,editorial_env=env),'requests':Mock()}
        modules['requests'].Session.return_value = __import__('unittest.mock').mock.MagicMock()
        with tempfile.TemporaryDirectory() as d, patch.object(studio,'ROOT',Path(d)), patch.dict(sys.modules,modules):
            plan = dict(dry_run=True,items=[{},dict(index=[])])
            for _ in range(2):
                self.assertEqual(studio.personal(plan,'sample')['sent'],1)
            with self.assertRaises(ValueError):
                studio.personal(plan,'wrong')
        self.assertEqual([c.args[0] for c in fake.call_args_list],['getChat','sendRichMessage','getChat','getChat'])
        self.assertEqual(fake.call_args_list[1].args[1]['chat_id'],uid)

    def test_old_studio_keeps_target_and_uses_writer_label(self):
        from unittest.mock import Mock
        pub = Mock()
        link = dict(type='url',url='https://game.example/',text='Источник')
        pub.prepare.return_value = ('title',json.dumps(dict(blocks=[dict(text=link),dict(text='#Игры')])),{})
        item = dict(rich_message=dict(blocks=[dict(labels=['Играть'])]))
        _,rich,_ = studio.preview_article(pub,item)
        assert json.loads(rich)['blocks'][0]['text']==dict(link,text='Играть')
