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
