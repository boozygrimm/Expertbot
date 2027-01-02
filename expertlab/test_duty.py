import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import news_duty as duty


class Launch(unittest.TestCase):
    def test_permission_and_duplicates(self):
        with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ),patch.object(duty,'fingerprint',create=True,return_value='ok'):
            root = Path(tmp).resolve()
            state = root/'state'
            state.mkdir()
            (root/'news').symlink_to(root/'release/trial.sh')
            with sqlite3.connect(state/'channel-delivery.db') as db:
                db.execute('CREATE TABLE posts(status TEXT,message INTEGER)')
                db.execute("INSERT INTO posts VALUES ('sent',30)")
            actions = []
            def run(command,*args,answer=''):
                if command=='systemctl':
                    return SimpleNamespace(stdout='active' if 'timer-on' in actions else 'inactive')
                actions.append(args[0])
                if args[0]=='channel':
                    (state/'channel.json').write_text(args[1])
                if args[0]=='auto-on':
                    self.assertEqual(answer,'@alcocoola\n')
                    (state/'automatic.json').write_text(json.dumps(dict(channel=answer.strip())))
                return SimpleNamespace(returncode=0)
            with patch.object(duty,'command',side_effect=run):
                (state/'trial.json').write_text(json.dumps(dict(skipped={'already_covered': 2},
                    preview={'stats': {'meeting_ok': 1, 'reader_cache_error': 1}})))
                (state/'courier.json').write_text(json.dumps(dict(at=123, result='stopped')))
                report = duty.duty(root,'duty','ok')
                self.assertEqual((report['last'], report['sent'], report['repeated']), (30, 1, 2))
                self.assertEqual(report['courier'], dict(at=123, result='stopped'))
                self.assertEqual(report['reader'], dict(meeting_ok=1, meeting_off=0, meeting_fallback=0, reader_cache_error=1))
                self.assertFalse(actions)
                self.assertTrue(duty.duty(root,'start-alcocoola','ok')['automatic'])
                self.assertEqual(duty.duty(root,'start-alcocoola','ok')['blocked'],'not_idle')
                self.assertTrue(duty.duty(root,'pause','ok')['paused'])
                self.assertEqual(actions,['channel-check','channel','timer-on','auto-on'])

    def test_image_diagnostics_do_not_disclose_content(self):
        import time
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp)/'state'
            state.mkdir()
            folder = state.parent/'illustrations/events'
            day = folder/time.strftime('%Y-%m-%d', time.gmtime())
            day.mkdir(parents=True)
            (day/('a'*64)).touch()
            (folder/('a'*64+'.jpg')).touch()
            (folder/(day.name+'-private.pause')).touch()
            with sqlite3.connect(state/'channel-delivery.db') as db:
                db.execute('CREATE TABLE posts(event,status,message)')
                db.execute("INSERT INTO posts VALUES ('private','sent',67)")
            queue = [dict(item=dict(event='private',image='none',image_reason='daily_limit',attachments={}))]
            trial = dict(preview=dict(channel=dict(missing_images={'1':'private'})))
            report = duty.art_status(state,queue,dict(images='auto'),trial)
            self.assertNotIn('private',json.dumps(report))
            self.assertEqual(report['days'][0],dict(utc=day.name,attempts=1,cached=1,pauses=1))
            self.assertEqual(report['queue'][0]['message'],67)
            self.assertEqual(report['queue'][0]['reason'],'daily_limit')

    def test_recent_only_confirmed(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp)
            with sqlite3.connect(state/'channel-delivery.db') as db:
                db.execute('CREATE TABLE posts(event,status,message)')
                db.execute('CREATE TABLE headlines(event,headline)')
                db.executemany('INSERT INTO posts VALUES (?,?,?)', [('a','sent',1),('b','unknown',2),('c','sent',3)])
                db.executemany('INSERT INTO headlines VALUES (?,?)',[('a','title'),('b','private'),('c','old')])
            slots = [dict(state='sent',item=dict(event=e,attachments=['private'],rich_message=dict(
                blocks=[dict(text='title'),dict(type='paragraph',text=e)]))) for e in 'abc']
            (state/'hourly.json').write_text(json.dumps(dict(slots=slots)))
            self.assertEqual(duty.recent(state),[dict(message=3,headline='old'),dict(message=1,headline='title',excerpt='a')])

    def test_mandarin_scope(self):
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp)
            row = dict(headline='Японский дзен на кончиках пальцев - симулятор чистки мандаринов',
                       scene='A single segment.',sources={'1':'private'})
            (state/'review-cache.json').write_text(json.dumps(dict(a=row,b=dict(headline='other',scene='private'))))
            (state/'previous-evidence.json').write_text(json.dumps(dict(a=row)))
            (state/'previous-sources.json').write_text(json.dumps({'1':dict(media=dict(kind='video_thumbnail',url='private'))}))
            report = duty.mandarin(state)
            self.assertEqual(report['cache'],[row['scene']])
            self.assertEqual(report['snapshots'][0]['media'],['video_thumbnail'])
            self.assertNotIn('private',json.dumps(report))
