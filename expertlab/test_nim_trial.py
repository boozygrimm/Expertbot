import unittest
from nim_trial import nim_exam


class Nim(unittest.TestCase):
    def test_exact_receipt(self):
        def call(packet):
            if 'tools' in packet:
                fn = dict(name='receipt', arguments='{"id":17}')
                return dict(choices=[dict(message=dict(tool_calls=[dict(type='function',id='r',function=fn)]))])
            return dict(choices=[dict(finish_reason='stop',message=dict(content=packet['messages'][-1]['content']))])
        report = {}
        nim_exam(call, report)
        self.assertEqual(report, dict(stage='receipt',matched=True))

    def test_reject(self):
        for name, arg in [('shell','17'),('receipt','18'),('receipt','17.0')]:
            fn = dict(name=name, arguments='{"id":'+arg+'}')
            report = {}
            nim_exam(lambda _: dict(choices=[dict(message=dict(tool_calls=[dict(type='function',id='r',function=fn)]))]), report)
            self.assertEqual(report, dict(stage='rejected'))

    def test_pi_sequence(self):
        from nim_trial import pi_step
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            for mode in ('plain','hint'):
                def step(value, call):
                    row = {}
                    pi_step(Path(tmp),'day',mode+':'+value,call,row)
                    return row
                self.assertEqual(step('offline',None)['stage'],'order')
                for value, name in [('start','registry'), ('offline','archive')]:
                    def answer(p):
                        self.assertEqual(p['messages'][0]['role']=='system', mode=='hint')
                        fn = dict(name=name,arguments='{"id":17}')
                        return dict(choices=[dict(message=dict(tool_calls=[dict(type='function',function=fn)]))])
                    self.assertEqual(step(value,answer)['stage'],name)
                row = step('12345678',lambda p:dict(choices=[dict(finish_reason='stop',message={'content':'12345678'})]))
                self.assertEqual(row['stage'],'matched')
                with self.assertRaises(FileExistsError):
                    step('start',None)
