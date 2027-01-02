import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class AtticTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def cli(self, *args, data='', ok=True):
        result = subprocess.run([sys.executable, Path(__file__).with_name('attic.py'),
                                 '--root', self.root, *args], input=data, text=True, capture_output=True)
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        return result.stdout

    def test_cycle(self):
        a = json.loads(self.cli('remember', data='{"source":"A","quote":"Ёжики","reflection":"лес"}'))
        b = json.loads(self.cli('remember', data='{"source":"B","question":"Зачем?"}'))
        self.cli('link', a,b)
        self.cli('link', b,a)
        row = json.loads(self.cli('recall', 'ЕЖИК*"'))
        self.assertEqual(row['quote'], 'Ёжики')
        self.assertEqual(row['related'], [b])
        archive = self.cli('export')
        self.cli('restore', data=archive,ok=False)
        self.root /= 'copy'
        self.root.mkdir()
        self.cli('restore', data=archive+'broken',ok=False)
        self.assertFalse(self.cli('export'))
        self.cli('restore', data=archive)
        self.assertEqual(archive, self.cli('export'))
        self.cli('replace',a,data='{"source":"A","episode":"исправлено"}')
        self.assertFalse(self.cli('recall','лес'))
        self.assertEqual(json.loads(self.cli('recall','исправ'))['related'],[b])
        self.cli('forget',a)
        self.assertEqual(json.loads(self.cli('show',b))['related'],[])
        self.assertFalse(self.cli('recall','исправ'))

    def test_journal(self):
        subprocess.run([sys.executable,Path(__file__).with_name('workshop.py'),'--root',self.root,
                        'record','--sha','a'*40,'--project','trial','--outcome','inconclusive',
                        '--question','Почему?','--finding','Дубль','--next-step','Повторить'],
                       capture_output=True,check=True)
        self.assertEqual(json.loads(self.cli('sync'))['added'],1)
        self.assertEqual(json.loads(self.cli('sync'))['added'],0)
        self.cli('forget',json.loads(self.cli('recall','дубль'))['id'])
        self.assertEqual(json.loads(self.cli('sync'))['added'],0)
        self.assertNotIn('Дубль',self.cli('export'))

    def test_private(self):
        self.cli('remember',data='{"source":"only"}',ok=False)
        self.assertEqual((self.root/'.attic/memory.sqlite').stat().st_mode & 0o777,0o600)
        (self.root/'.attic').chmod(0o755)
        self.cli('export',ok=False)

    def test_delivery(self):
        a = json.loads(self.cli('remember', data='{"source":"a","quote":"one"}'))
        b = json.loads(self.cli('remember', data='{"source":"b","quote":"two"}'))
        self.cli('link',a,b)
        packet = self.cli('pack')
        self.root /= 'remote'
        self.root.mkdir()
        self.cli('remember',data='{"source":"local","question":"why"}')
        original = self.cli('export')
        self.cli('merge',data=packet.replace('one','bad'),ok=False)
        self.assertEqual(json.loads(self.cli('inspect',data=packet)),{'added':2,'links':1})
        self.assertEqual(original,self.cli('export'))
        self.cli('merge',data=packet)
        self.assertEqual(json.loads(self.cli('merge',data=packet)),{'added':0,'links':0})
        self.assertEqual(len(self.cli('export').splitlines()),3)
        self.cli('replace',b,data='{"source":"local","quote":"new"}')
        edited = self.cli('export')
        self.cli('merge',data=packet,ok=False)
        self.assertEqual(edited,self.cli('export'))
        self.cli('forget',a)
        self.cli('forget',b)
        self.cli('merge',data=packet,ok=False)
        self.assertFalse(self.cli('recall','one'))

    def test_associations_across_processes(self):
        def add(text, *ids):
            data = dict(source='fixture', episode=text, related=ids)
            return json.loads(self.cli('remember', data=json.dumps(data)))

        a = add('Маяк')
        b = add('Прилив', a)
        c = add('Расписание', b)
        d = add('Пересадка', c)
        self.cli('link', b, d)
        add('Остановка', c)
        self.assertEqual(json.loads(self.cli('recall','маяк'))['id'],a)
        rows = [json.loads(line) for line in self.cli('trail','маяк').splitlines()]
        self.assertEqual([row['match'] for row in rows],['text','link','link','link'])
        self.assertEqual({r['memory']['id'] for r in rows},{a,b,c,d})
        self.assertIn([a,b,c],[row['path'] for row in rows])
        self.cli('forget', b)
        self.assertEqual(json.loads(self.cli('trail','маяк'))['path'],[a])
        self.cli('remember', data=json.dumps(dict(source='fixture', episode='Ошибка', related=[a,b])),ok=False)
        self.assertFalse(self.cli('recall','Ошибка'))
        self.assertFalse(json.loads(self.cli('show',a))['related'])


class RevisionTest(unittest.TestCase):
    def test_corrections_survive_restore_and_do_not_follow_plain_links(self):
        import attic
        with tempfile.TemporaryDirectory() as tmp:
            db = attic.connect(Path(tmp))
            original = attic.remember(db,dict(source='test',episode='маяк'))
            patch = dict(source='corrects:'+original+' протокол',episode='Отменено')
            with self.assertRaises(ValueError):
                attic.remember(db,patch)
            for i in range(14):
                attic.remember(db,dict(source='ordinary',episode=str(i),related=[original]))
            ids = [attic.remember(db,dict(patch,related=[original])) for _ in range(2)]
            (Path(tmp)/'copy').mkdir()
            restored = attic.connect(Path(tmp)/'copy')
            attic.merge(restored,attic.pack(db))
            hits = list(attic.trail(restored,'маяк'))
            self.assertCountEqual(hits[0]['review_required'],ids)
            self.assertCountEqual([x['memory']['id'] for x in hits[1:3]],ids)
            self.assertNotIn('review_required',hits[1])
            restored.close()
            db.close()
