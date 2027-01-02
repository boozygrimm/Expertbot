import unittest
from cloud_passport import model_index


class Passport(unittest.TestCase):
    def test_pagination(self):
        def page(name):
            return 200, dict(success=True, result=[dict(name=name, task=dict(name='Text Generation'), secret='private')],
                             result_info=dict(total_count=2))
        pages = iter([page('@cf/test/one'), page('@cf/test/two')])
        data = model_index(lambda _: next(pages))
        self.assertTrue(data['complete'])
        self.assertNotIn('private', str(data))
        self.assertEqual(data['pages'], 2)
        self.assertFalse(model_index(lambda _: page('@cf/test/one'))['complete'])
        self.assertFalse(model_index(lambda _: page('not a model'))['complete'])
        self.assertFalse(model_index(lambda _: (429, {}))['complete'])

    def test_analytics(self):
        from cloud_passport import inference_stats
        schema = dict(totals=dict(fields=[dict(name='neurons')]),
                      filters=dict(inputFields=[dict(name='datetime_'+x) for x in ('geq', 'leq')]))
        row = dict(count=2, sum=dict(neurons=208.4, unrelated=123))
        responses = iter([dict(data=schema), dict(data=dict(viewer=dict(accounts=[dict(aiInferenceAdaptiveGroups=[row])])) )])
        result = inference_stats(lambda *_: (200, next(responses)), 'a'*32)
        self.assertEqual(result['observed'], {'count':2, 'neurons':208.4})
        self.assertNotIn('observed', inference_stats(lambda *_: (403, {}), 'b'*32))
